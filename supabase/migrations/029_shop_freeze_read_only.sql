-- A frozen shop only simulates offline mode for product-catalog changes.
-- Sales, returns, cash operations and other business writes continue to sync.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.block_frozen_shop_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_old jsonb;
  v_new jsonb;
  v_shop_ids uuid[];
BEGIN
  -- Platform administration and trusted service jobs must still be able to
  -- update billing, repair data, and process migrations.
  IF COALESCE(auth.role(), '') = 'service_role' OR public.is_super_admin() THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_old := to_jsonb(OLD);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_new := to_jsonb(NEW);
  END IF;

  v_shop_ids := ARRAY[
    NULLIF(v_old ->> 'shop_id', '')::uuid,
    NULLIF(v_old ->> 'current_location_shop_id', '')::uuid,
    NULLIF(v_old ->> 'from_shop_id', '')::uuid,
    NULLIF(v_old ->> 'to_shop_id', '')::uuid,
    NULLIF(v_new ->> 'shop_id', '')::uuid,
    NULLIF(v_new ->> 'current_location_shop_id', '')::uuid,
    NULLIF(v_new ->> 'from_shop_id', '')::uuid,
    NULLIF(v_new ->> 'to_shop_id', '')::uuid
  ];

  IF EXISTS (
    SELECT 1
    FROM public.shop_settings AS settings
    WHERE settings.shop_id = ANY(v_shop_ids)
      AND (settings.is_frozen OR settings.subscription_status = 'frozen')
  ) THEN
    IF TG_OP IN ('INSERT', 'DELETE') THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = 'SHOP_FROZEN: Из-за неоплаты изменения товаров временно приостановлены.';
    END IF;

    -- Direct authenticated writes are catalog edits. The SECURITY DEFINER
    -- sale, return and branch-transfer RPCs may still update operational fields.
    IF current_user IN ('authenticated', 'anon')
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
       OR (to_jsonb(OLD) - ARRAY['status', 'current_location_shop_id', 'updated_at'])
          IS DISTINCT FROM
          (to_jsonb(NEW) - ARRAY['status', 'current_location_shop_id', 'updated_at']) THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = 'SHOP_FROZEN: Из-за неоплаты изменения товаров временно приостановлены.';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

-- Remove the broad guard if this migration was ever applied before. Only
-- catalog inserts/deletes/edits are restricted; financial and sales tables stay
-- writable, and SECURITY DEFINER RPCs may adjust product sale/stock state.
DO $$
DECLARE
  v_table record;
BEGIN
  FOR v_table IN
    SELECT DISTINCT event_object_table AS table_name
    FROM information_schema.triggers
    WHERE event_object_schema = 'public'
      AND trigger_name = 'frozen_shop_write_guard'
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS frozen_shop_write_guard ON public.%I',
      v_table.table_name
    );
  END LOOP;
END;
$$;

DROP TRIGGER IF EXISTS frozen_shop_write_guard ON public.products;
CREATE TRIGGER frozen_shop_write_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.block_frozen_shop_write();

CREATE OR REPLACE FUNCTION public.superadmin_set_shop_frozen(_shop_id uuid, _frozen boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_paid_until date;
  v_was_frozen boolean;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: requires super_admin role'
      USING errcode = '42501';
  END IF;

  IF _frozen IS NULL THEN
    RAISE EXCEPTION 'Parameter _frozen is required'
      USING errcode = '22023';
  END IF;

  SELECT ss.paid_until, (ss.is_frozen OR ss.subscription_status = 'frozen')
  INTO v_paid_until, v_was_frozen
  FROM public.shop_settings AS ss
  WHERE ss.shop_id = _shop_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shop not found: %', _shop_id
      USING errcode = 'P0002';
  END IF;

  UPDATE public.shop_settings
  SET is_frozen = _frozen,
      frozen_at = CASE WHEN _frozen THEN COALESCE(frozen_at, now()) ELSE NULL END,
      frozen_by = CASE WHEN _frozen THEN auth.uid() ELSE NULL END,
      subscription_status = CASE
        WHEN _frozen THEN 'frozen'
        WHEN v_paid_until IS NULL THEN 'trial'
        WHEN v_paid_until >= CURRENT_DATE THEN 'active'
        ELSE 'past_due'
      END,
      updated_at = now()
  WHERE shop_id = _shop_id;

  IF _frozen AND NOT v_was_frozen THEN
    INSERT INTO public.store_notifications
      (shop_id, recipient_profile_id, created_by, title, message)
    VALUES
      (_shop_id, NULL, auth.uid(),
       'Ограничено изменение товаров',
       'Из-за неоплаты добавление, изменение и удаление товаров отключены. Продажи, возвраты, касса и денежные операции продолжают работать и сохраняются на сервере.');
  ELSIF NOT _frozen AND v_was_frozen THEN
    INSERT INTO public.store_notifications
      (shop_id, recipient_profile_id, created_by, title, message)
    VALUES
      (_shop_id, NULL, auth.uid(),
       'Изменение товаров восстановлено',
       'Ограничения сняты. Добавление, изменение и удаление товаров снова доступны.');
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.superadmin_set_shop_frozen(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.superadmin_set_shop_frozen(uuid, boolean) TO authenticated;

COMMIT;
