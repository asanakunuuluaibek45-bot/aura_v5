-- 036: staff write lockdown and security audit log.
--
-- Before this migration any approved employee could change sales, returns,
-- cash operations and product cards straight through the Supabase REST API
-- (the anon key ships with the app), bypassing the permission checks that
-- live in server actions. Such edits were not recorded anywhere durable:
-- action_history keeps only the last 50 entries per shop.
--
-- After this migration:
--   * sales, sale_returns and cash_operations are written only by the
--     SECURITY DEFINER RPCs; direct UPDATE is admin-only, direct INSERT is closed;
--   * a seller's direct product writes are limited by a trigger to what the
--     server actions already allow (see lib/seller-permissions.ts);
--   * delete_product is admin-only, as in the UI;
--   * every UPDATE/DELETE of those tables lands in security_audit_log, which
--     no employee can edit and only shop admins can read.
--
-- "Direct" vs "RPC" is told apart by current_user, as in 029: PostgREST runs
-- statements as authenticated/anon, while SECURITY DEFINER RPCs run as their owner.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Security audit log
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.security_audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES public.shop_settings(shop_id) ON DELETE CASCADE,
  table_name text NOT NULL,
  row_id uuid,
  operation text NOT NULL CHECK (operation IN ('UPDATE', 'DELETE')),
  via text NOT NULL CHECK (via IN ('direct', 'rpc')),
  changed_fields text[] NOT NULL DEFAULT ARRAY[]::text[],
  -- What was changed, as it looked before: product name and SKU, receipt
  -- date and total, cash reason… so an entry is readable on its own.
  subject text,
  old_values jsonb,
  new_values jsonb,
  actor_id uuid,
  actor_name text NOT NULL DEFAULT 'Система',
  actor_role text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Databases that ran an earlier draft of this migration lack the column.
ALTER TABLE public.security_audit_log ADD COLUMN IF NOT EXISTS subject text;

CREATE INDEX IF NOT EXISTS security_audit_log_shop_id_idx
  ON public.security_audit_log (shop_id, id DESC);

ALTER TABLE public.security_audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.security_audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.security_audit_log TO authenticated;

DROP POLICY IF EXISTS "security_audit_log: admin read" ON public.security_audit_log;
CREATE POLICY "security_audit_log: admin read" ON public.security_audit_log
  FOR SELECT TO authenticated
  USING (public.is_shop_admin() AND shop_id = public.current_shop_id());

CREATE OR REPLACE FUNCTION public.capture_security_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_via text := TG_ARGV[0];
  v_old jsonb := to_jsonb(OLD);
  v_new jsonb;
  v_row jsonb;
  v_shop uuid;
  v_changed text[] := ARRAY[]::text[];
  v_old_values jsonb;
  v_new_values jsonb;
  v_actor uuid := auth.uid();
  v_actor_name text;
  v_actor_role text;
  v_subject text;
  -- Product fields that matter for money and stock. Other card edits stay in
  -- action_history, which already records them for undo.
  v_product_fields constant text[] := ARRAY[
    'purchase_price', 'price_per_gram_purchase',
    'purchase_price_visible', 'price_per_gram_purchase_visible',
    'sale_price', 'price_per_gram_sale', 'weight', 'metal',
    'status', 'deleted_at', 'shop_id', 'current_location_shop_id', 'business_id',
    'created_by', 'consignment_operation_id', 'consignment_at', 'consignment_by'
  ];
  -- Normal results of sales, returns, transfers and consignment RPCs.
  v_product_rpc_noise constant text[] := ARRAY[
    'status', 'current_location_shop_id',
    'consignment_operation_id', 'consignment_at', 'consignment_by'
  ];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_new := to_jsonb(NEW);
    v_row := v_new;
  ELSE
    v_row := v_old;
  END IF;

  v_shop := coalesce(
    nullif(v_row ->> 'current_location_shop_id', '')::uuid,
    nullif(v_row ->> 'shop_id', '')::uuid
  );
  -- A shop being deleted takes its log with it (FK cascade); rows touched after
  -- its settings row is gone are not logged.
  IF v_shop IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.shop_settings s WHERE s.shop_id = v_shop
  ) THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    SELECT coalesce(array_agg(n.key ORDER BY n.key), ARRAY[]::text[])
      INTO v_changed
      FROM jsonb_each(v_new) AS n
     WHERE n.value IS DISTINCT FROM v_old -> n.key
       AND n.key NOT IN ('updated_at', 'client_op_id');

    IF TG_TABLE_NAME = 'products' THEN
      v_changed := ARRAY(
        SELECT k FROM unnest(v_changed) AS k
         WHERE k = ANY (v_product_fields)
           AND NOT (v_via = 'rpc' AND k = ANY (v_product_rpc_noise))
      );
    END IF;

    IF cardinality(v_changed) = 0 THEN
      RETURN NULL;
    END IF;

    SELECT jsonb_object_agg(k, v_old -> k), jsonb_object_agg(k, v_new -> k)
      INTO v_old_values, v_new_values
      FROM unnest(v_changed) AS k;
  ELSE
    v_old_values := v_old;
    v_new_values := NULL;
  END IF;

  v_subject := left(CASE TG_TABLE_NAME
    WHEN 'products' THEN concat_ws(' · ', v_old ->> 'name', v_old ->> 'sku')
    WHEN 'sales' THEN concat_ws(' · ',
      'Чек ' || to_char((v_old ->> 'created_at')::timestamptz AT TIME ZONE 'Asia/Bishkek', 'DD.MM.YYYY HH24:MI'),
      to_char((v_old ->> 'total')::numeric, 'FM999999999990') || ' с', nullif(v_old ->> 'customer_name', ''))
    WHEN 'sale_returns' THEN concat_ws(' · ', 'Возврат: ' || (v_old ->> 'item_name'), to_char((v_old ->> 'amount')::numeric, 'FM999999999990') || ' с')
    WHEN 'cash_operations' THEN concat_ws(' · ', v_old ->> 'reason', to_char((v_old ->> 'amount')::numeric, 'FM999999999990') || ' с')
  END, 200);

  SELECT nullif(btrim(p.full_name), ''), p.role::text
    INTO v_actor_name, v_actor_role
    FROM public.profiles p
   WHERE p.id = v_actor;

  INSERT INTO public.security_audit_log (
    shop_id, table_name, row_id, operation, via, changed_fields, subject,
    old_values, new_values, actor_id, actor_name, actor_role
  ) VALUES (
    v_shop, TG_TABLE_NAME, nullif(v_row ->> 'id', '')::uuid, TG_OP, v_via, v_changed, v_subject,
    v_old_values, v_new_values, v_actor, coalesce(v_actor_name, 'Система'), v_actor_role
  );
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.capture_security_audit() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['sales', 'sale_returns', 'cash_operations', 'products'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS security_audit_direct ON public.%I', v_table);
    EXECUTE format('DROP TRIGGER IF EXISTS security_audit_rpc ON public.%I', v_table);
    EXECUTE format(
      'CREATE TRIGGER security_audit_direct AFTER UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW WHEN (current_user IN (''authenticated'', ''anon'')) '
      'EXECUTE FUNCTION public.capture_security_audit(''direct'')', v_table);
    EXECUTE format(
      'CREATE TRIGGER security_audit_rpc AFTER UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW WHEN (current_user NOT IN (''authenticated'', ''anon'')) '
      'EXECUTE FUNCTION public.capture_security_audit(''rpc'')', v_table);
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Sales, returns and cash: RPC-only for staff, admin-only direct UPDATE
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "sales: shop update" ON public.sales;
DROP POLICY IF EXISTS "sales: insert own" ON public.sales;
DROP POLICY IF EXISTS "sales: admin update" ON public.sales;
CREATE POLICY "sales: admin update" ON public.sales
  FOR UPDATE TO authenticated
  USING (public.is_shop_admin() AND shop_id = public.current_shop_id())
  WITH CHECK (public.is_shop_admin() AND shop_id = public.current_shop_id());

DROP POLICY IF EXISTS "sale_returns: shop update" ON public.sale_returns;
DROP POLICY IF EXISTS "sale_returns: shop insert" ON public.sale_returns;
DROP POLICY IF EXISTS "sale_returns: admin update" ON public.sale_returns;
CREATE POLICY "sale_returns: admin update" ON public.sale_returns
  FOR UPDATE TO authenticated
  USING (public.is_shop_admin() AND shop_id = public.current_shop_id())
  WITH CHECK (public.is_shop_admin() AND shop_id = public.current_shop_id());

DROP POLICY IF EXISTS "cash_operations: shop update" ON public.cash_operations;
DROP POLICY IF EXISTS "cash_operations: insert own" ON public.cash_operations;
DROP POLICY IF EXISTS "cash_operations: admin update" ON public.cash_operations;
CREATE POLICY "cash_operations: admin update" ON public.cash_operations
  FOR UPDATE TO authenticated
  USING (public.is_shop_admin() AND shop_id = public.current_shop_id())
  WITH CHECK (public.is_shop_admin() AND shop_id = public.current_shop_id());

-- The only cash insert path left for staff. It already takes the user and shop
-- from auth.uid()/current_shop_id() and limits sellers to outcomes, so it no
-- longer needs (and must not rely on) the INSERT policy dropped above.
ALTER FUNCTION public.create_cash_operation_atomic(
  text, text, numeric, text, numeric, numeric, text, boolean, boolean, uuid, timestamptz
) SECURITY DEFINER;

-- Migration 006 already does this, but schema.sql (and any later
-- CREATE OR REPLACE) leaves the sale RPC as INVOKER. With the INSERT policy on
-- sales gone and the product guard below, an INVOKER sale would fail.
ALTER FUNCTION public.commit_offline_sale(text, jsonb) SECURITY DEFINER;

-- Stop here if the live database has other staff write policies we do not know.
DO $$
DECLARE
  v_unknown text;
BEGIN
  SELECT string_agg(format('%s: %s (%s)', tablename, policyname, cmd), '; ')
    INTO v_unknown
    FROM pg_policies
   WHERE schemaname = 'public'
     AND tablename IN ('sales', 'sale_returns', 'cash_operations')
     AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
     AND permissive = 'PERMISSIVE'
     AND NOT ('service_role' = ANY (roles))
     AND coalesce(qual, '') || ' ' || coalesce(with_check, '')
         !~ 'is_shop_admin\(\)|is_super_admin\(\)';
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 036: unexpected staff write policies remain: %', v_unknown;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Products: enforce seller permissions in the database
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.product_field_labels(_fields text[])
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT string_agg(coalesce(
    jsonb_build_object(
      'purchase_price', 'оптовую цену', 'price_per_gram_purchase', 'оптовую цену за грамм',
      'purchase_price_visible', 'цену продажи', 'price_per_gram_purchase_visible', 'цену продажи за грамм',
      'weight', 'вес товара с ценой за грамм', 'status', 'статус', 'deleted_at', 'удаление',
      'created_by', 'автора', 'shop_id', 'магазин', 'current_location_shop_id', 'филиал',
      'business_id', 'бизнес', 'sku', 'артикул', 'article_prefix', 'артикул', 'article_seq', 'артикул'
    ) ->> f, f), ', ')
  FROM unnest(_fields) AS f
$$;

CREATE OR REPLACE FUNCTION public.guard_staff_product_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_wholesale boolean;
  v_old jsonb;
  v_new jsonb;
  v_denied text[];
  -- Same list as PRODUCT_EDIT_FIELDS (lib/local-db/product-record.ts) minus
  -- prices, plus bookkeeping columns the sync engine sets.
  v_card_fields constant text[] := ARRAY[
    'name', 'category', 'metal', 'metal_color', 'weight', 'size', 'stones',
    'description', 'sale_price', 'price_per_gram_sale', 'image_url', 'images',
    'supplier_name', 'supplier_phone', 'is_hidden', 'updated_at', 'client_op_id'
  ];
  v_price_fields constant text[] := ARRAY[
    'purchase_price', 'price_per_gram_purchase',
    'purchase_price_visible', 'price_per_gram_purchase_visible'
  ];
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR v_profile.status::text <> 'approved' THEN
    RAISE EXCEPTION 'Нет доступа к товарам магазина' USING ERRCODE = '42501';
  END IF;
  IF v_profile.role::text IN ('admin', 'super_admin') THEN
    RETURN NEW;
  END IF;

  -- «Добавлять товары» implies the wholesale price (lib/seller-permissions.ts).
  v_wholesale := coalesce(v_profile.can_manage_wholesale_price, false)
              OR coalesce(v_profile.can_add_products, false);

  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by IS DISTINCT FROM auth.uid()
       OR NEW.status::text <> 'in_stock'
       OR NEW.deleted_at IS NOT NULL
       OR NEW.consignment_operation_id IS NOT NULL THEN
      RAISE EXCEPTION 'Продавец может добавить только новый товар на склад от своего имени'
        USING ERRCODE = '42501';
    END IF;
    IF coalesce(v_profile.can_add_products, false) THEN
      RETURN NEW;
    END IF;
    -- Scrap intake at the till (createScrapIntakeProduct): no sale price,
    -- photos, description or stones.
    IF coalesce(NEW.purchase_price_visible, 0) = 0
       AND coalesce(NEW.price_per_gram_purchase_visible, 0) = 0
       AND coalesce(cardinality(NEW.images), 0) = 0
       AND nullif(btrim(coalesce(NEW.image_url, '')), '') IS NULL
       AND nullif(btrim(coalesce(NEW.description, '')), '') IS NULL
       AND nullif(btrim(coalesce(NEW.stones, '')), '') IS NULL THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Добавлять товары может администратор или продавец с разрешением'
      USING ERRCODE = '42501';
  END IF;

  -- UPDATE: only card fields, and prices only with the wholesale permission.
  v_old := to_jsonb(OLD);
  v_new := to_jsonb(NEW);
  SELECT array_agg(n.key ORDER BY n.key)
    INTO v_denied
    FROM jsonb_each(v_new) AS n
   WHERE n.value IS DISTINCT FROM v_old -> n.key
     AND NOT (n.key = ANY (v_card_fields))
     AND NOT (n.key = ANY (v_price_fields));

  IF NOT v_wholesale THEN
    -- The product form sends hidden prices back unchanged, except that it
    -- saves 0 as NULL. NULL -> 0 is a real change: the price floor (034) is
    -- coalesce(purchase_price_visible, purchase_price), so it would drop to 0.
    SELECT v_denied || coalesce(array_agg(f), ARRAY[]::text[])
      INTO v_denied
      FROM unnest(v_price_fields) AS f
     WHERE (v_new ->> f)::numeric IS DISTINCT FROM (v_old ->> f)::numeric
       AND NOT ((v_old ->> f)::numeric = 0 AND v_new ->> f IS NULL);
    -- With a per-gram price the weight sets the total and the seller's price
    -- floor (034): zeroing the weight would zero the floor.
    IF NEW.weight IS DISTINCT FROM OLD.weight
       AND (coalesce(OLD.price_per_gram_purchase_visible, 0) > 0
            OR coalesce(OLD.price_per_gram_purchase, 0) > 0) THEN
      v_denied := array_append(v_denied, 'weight');
    END IF;
  END IF;

  IF cardinality(v_denied) > 0 THEN
    RAISE EXCEPTION 'Недостаточно прав, чтобы изменить: % (поля: %)',
      public.product_field_labels(v_denied), array_to_string(v_denied, ', ')
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_staff_product_write() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_staff_product_write ON public.products;
CREATE TRIGGER guard_staff_product_write
  BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW
  WHEN (current_user IN ('authenticated', 'anon'))
  EXECUTE FUNCTION public.guard_staff_product_write();

-- delete_product: the UI offers deletion to admins only; the RPC did not check.
DO $$
BEGIN
  IF to_regprocedure('public.delete_product_unchecked(uuid)') IS NULL THEN
    ALTER FUNCTION public.delete_product(uuid) RENAME TO delete_product_unchecked;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_product_unchecked(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.delete_product(_product_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  IF NOT public.is_shop_admin() THEN
    RAISE EXCEPTION 'Удалять товары может только администратор' USING ERRCODE = '42501';
  END IF;
  RETURN public.delete_product_unchecked(_product_id);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_product(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_product(uuid) TO authenticated;

-- undo_action runs as the owner, so the product guard above never sees it.
-- Apply the same rules at its entry point: undoing a product creation
-- hard-deletes the product (admin-only, like delete_product; a seller could
-- otherwise make scrap bought at the till disappear while the payout stays),
-- and undoing a card edit may restore prices or a per-gram weight only for
-- employees allowed to set them. Sale, cash and rate undo are already
-- admin-only inside undo_action_v40.
DO $$
BEGIN
  IF to_regprocedure('public.undo_action_unchecked(uuid)') IS NULL THEN
    ALTER FUNCTION public.undo_action(uuid) RENAME TO undo_action_unchecked;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.undo_action_unchecked(uuid) FROM PUBLIC, anon, authenticated;
-- Only reachable through undo_action; never callable directly by staff.
REVOKE ALL ON FUNCTION public.undo_action_v40(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.undo_edit_action(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.undo_action(_action_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_action public.action_history%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_denied text[];
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = auth.uid();
  IF FOUND AND v_profile.role::text NOT IN ('admin', 'super_admin') THEN
    SELECT * INTO v_action FROM public.action_history
     WHERE id = _action_id AND shop_id = public.current_shop_id();
    IF FOUND AND v_action.entity_type = 'product_create' THEN
      RAISE EXCEPTION 'Отменить добавление товара может только администратор' USING ERRCODE = '42501';
    END IF;
    IF FOUND AND v_action.entity_type = 'product'
       AND NOT (coalesce(v_profile.can_manage_wholesale_price, false)
                OR coalesce(v_profile.can_add_products, false)) THEN
      SELECT * INTO v_product FROM public.products WHERE id = v_action.entity_id;
      v_denied := ARRAY(
        SELECT f FROM unnest(v_action.changed_fields) AS f
         WHERE f IN ('purchase_price', 'price_per_gram_purchase',
                     'purchase_price_visible', 'price_per_gram_purchase_visible')
            OR (f = 'weight' AND (coalesce(v_product.price_per_gram_purchase_visible, 0) > 0
                                  OR coalesce(v_product.price_per_gram_purchase, 0) > 0
                                  OR coalesce((v_action.prev_state ->> 'price_per_gram_purchase_visible')::numeric, 0) > 0
                                  OR coalesce((v_action.prev_state ->> 'price_per_gram_purchase')::numeric, 0) > 0))
      );
      IF cardinality(v_denied) > 0 THEN
        RAISE EXCEPTION 'Недостаточно прав, чтобы отменить изменение: %', public.product_field_labels(v_denied)
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN public.undo_action_unchecked(_action_id);
END;
$$;

REVOKE ALL ON FUNCTION public.undo_action(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.undo_action(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
