BEGIN;
SET LOCAL lock_timeout = '5s';

-- Shop names are unique platform-wide, ignoring case and surrounding spaces.
-- Registration joins an existing shop by name, so a duplicate name silently
-- split one store into two (branch approval and rename never checked names,
-- and registration only searched profiles, not shop_settings).

LOCK TABLE public.shop_settings IN SHARE ROW EXCLUSIVE MODE;

-- 1. Rename existing duplicates. The shop with the most product cards (then the
--    earliest member) keeps its name; the rest get " (2)", " (3)", ...
--    Data is only renamed, never deleted.
DO $$
DECLARE
  v_row record;
  v_base text;
  v_candidate text;
  v_n int;
BEGIN
  FOR v_row IN
    WITH ranked AS (
      SELECT s.shop_id,
             s.shop_name,
             pg_catalog.row_number() OVER (
               PARTITION BY pg_catalog.lower(pg_catalog.btrim(s.shop_name))
               ORDER BY
                 (SELECT pg_catalog.count(*) FROM public.products AS p WHERE p.shop_id = s.shop_id) DESC,
                 (SELECT pg_catalog.min(pr.created_at) FROM public.profiles AS pr WHERE pr.shop_id = s.shop_id) ASC NULLS LAST,
                 s.shop_id
             ) AS rn
      FROM public.shop_settings AS s
      WHERE nullif(pg_catalog.btrim(s.shop_name), '') IS NOT NULL
    )
    SELECT shop_id, shop_name FROM ranked WHERE rn > 1 ORDER BY shop_name, shop_id
  LOOP
    v_base := pg_catalog.btrim(v_row.shop_name);
    v_n := 2;
    LOOP
      v_candidate := pg_catalog.left(v_base, 190) || ' (' || v_n || ')';
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM public.shop_settings AS s
        WHERE pg_catalog.lower(pg_catalog.btrim(s.shop_name)) = pg_catalog.lower(v_candidate)
      );
      v_n := v_n + 1;
    END LOOP;
    UPDATE public.shop_settings SET shop_name = v_candidate, updated_at = pg_catalog.now()
     WHERE shop_id = v_row.shop_id;
    UPDATE public.profiles SET shop_name = v_candidate
     WHERE shop_id = v_row.shop_id AND shop_name IS NOT DISTINCT FROM v_row.shop_name;
  END LOOP;
END;
$$;

-- 2. Friendly error for every write path (registration, branch approval,
--    rename, super-admin edits); the unique index below closes races.
CREATE OR REPLACE FUNCTION public.guard_unique_shop_name()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF nullif(pg_catalog.btrim(NEW.shop_name), '') IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.shop_name IS DISTINCT FROM OLD.shop_name)
     AND EXISTS (
       SELECT 1 FROM public.shop_settings AS s
       WHERE s.shop_id <> NEW.shop_id
         AND pg_catalog.lower(pg_catalog.btrim(s.shop_name))
             = pg_catalog.lower(pg_catalog.btrim(NEW.shop_name))
     ) THEN
    RAISE EXCEPTION 'Магазин с названием «%» уже существует. Выберите другое название.',
      pg_catalog.btrim(NEW.shop_name)
      USING errcode = '23505';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_unique_shop_name() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_unique_shop_name ON public.shop_settings;
CREATE TRIGGER guard_unique_shop_name
  BEFORE INSERT OR UPDATE OF shop_name ON public.shop_settings
  FOR EACH ROW EXECUTE FUNCTION public.guard_unique_shop_name();

CREATE UNIQUE INDEX IF NOT EXISTS shop_settings_shop_name_unique
  ON public.shop_settings (pg_catalog.lower(pg_catalog.btrim(shop_name)))
  WHERE nullif(pg_catalog.btrim(shop_name), '') IS NOT NULL;

-- 3. Registration finds the existing shop in shop_settings, case-insensitively.
CREATE OR REPLACE FUNCTION public.find_shop_id_by_name(_shop_name text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.shop_id
  FROM public.shop_settings AS s
  WHERE pg_catalog.lower(pg_catalog.btrim(s.shop_name))
        = pg_catalog.lower(pg_catalog.btrim(_shop_name))
    -- Only a business's main shop can be joined by name. Branches are opened
    -- by their owner; a sign-up with a branch name hits the unique-name error.
    AND s.shop_id = s.business_id
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.find_shop_id_by_name(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_shop_name text := nullif(btrim(new.raw_user_meta_data ->> 'shop_name'), '');
  v_shop_address text := nullif(btrim(new.raw_user_meta_data ->> 'shop_address'), '');
  v_full_name text := coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'name'), '')
  );
  v_shop_id uuid;
BEGIN
  IF v_shop_name IS NOT NULL THEN
    IF v_shop_address IS NULL OR length(v_shop_address) > 240 THEN
      RAISE EXCEPTION 'Укажите адрес магазина длиной до 240 символов' USING ERRCODE = '22023';
    END IF;
    v_shop_id := public.find_shop_id_by_name(v_shop_name);
    IF v_shop_id IS NULL THEN
      v_shop_id := gen_random_uuid();
    END IF;
  END IF;

  INSERT INTO public.profiles (
    id, full_name, shop_name, shop_id, phone, requested_role, email, status
  ) VALUES (
    new.id,
    v_full_name,
    v_shop_name,
    v_shop_id,
    new.raw_user_meta_data ->> 'phone',
    nullif(new.raw_user_meta_data ->> 'requested_role', ''),
    new.email,
    'pending'
  )
  ON CONFLICT (id) DO NOTHING;

  IF v_shop_id IS NOT NULL THEN
    INSERT INTO public.shop_settings AS existing (shop_id, shop_name, shop_address)
    VALUES (v_shop_id, v_shop_name, v_shop_address)
    ON CONFLICT (shop_id) DO UPDATE
      SET shop_name = coalesce(existing.shop_name, excluded.shop_name),
          shop_address = coalesce(existing.shop_address, excluded.shop_address);
  END IF;
  RETURN new;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_google_registration(
  _full_name text,
  _shop_name text,
  _shop_address text,
  _phone text DEFAULT NULL,
  _requested_role text DEFAULT 'seller'
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_profile_status text;
  v_profile_shop_name text;
  v_profile_requested_role text;
  v_profile_shop_id uuid;
  v_full_name text := nullif(btrim(_full_name), '');
  v_shop_name text := nullif(btrim(_shop_name), '');
  v_shop_address text := nullif(btrim(_shop_address), '');
  v_phone text := nullif(btrim(_phone), '');
  v_requested_role text := coalesce(nullif(btrim(_requested_role), ''), 'seller');
  v_shop_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Требуется авторизация' USING ERRCODE = '42501';
  END IF;
  IF v_full_name IS NULL OR length(v_full_name) > 160 THEN
    RAISE EXCEPTION 'Укажите имя длиной не более 160 символов' USING ERRCODE = '22023';
  END IF;
  IF v_shop_name IS NULL OR length(v_shop_name) > 200 THEN
    RAISE EXCEPTION 'Укажите название магазина длиной не более 200 символов' USING ERRCODE = '22023';
  END IF;
  IF v_shop_address IS NULL OR length(v_shop_address) > 240 THEN
    RAISE EXCEPTION 'Укажите адрес магазина длиной до 240 символов' USING ERRCODE = '22023';
  END IF;
  IF v_phone IS NOT NULL AND length(v_phone) > 50 THEN
    RAISE EXCEPTION 'Номер телефона не должен превышать 50 символов' USING ERRCODE = '22023';
  END IF;
  IF v_requested_role NOT IN ('seller', 'admin') THEN
    RAISE EXCEPTION 'Недопустимая запрашиваемая роль' USING ERRCODE = '22023';
  END IF;

  SELECT status::text, shop_name, requested_role, shop_id
    INTO v_profile_status, v_profile_shop_name, v_profile_requested_role, v_profile_shop_id
    FROM public.profiles
   WHERE id = auth.uid()
   FOR UPDATE;
  IF NOT FOUND OR v_profile_status <> 'pending'
     OR v_profile_shop_name IS NOT NULL OR v_profile_requested_role IS NOT NULL THEN
    RAISE EXCEPTION 'Регистрацию Google нельзя изменить' USING ERRCODE = '42501';
  END IF;

  v_shop_id := public.find_shop_id_by_name(v_shop_name);
  IF v_shop_id IS NULL THEN
    v_shop_id := coalesce(v_profile_shop_id, gen_random_uuid());
  END IF;

  INSERT INTO public.shop_settings AS existing (shop_id, shop_name, shop_address)
  VALUES (v_shop_id, v_shop_name, v_shop_address)
  ON CONFLICT (shop_id) DO UPDATE
    SET shop_name = coalesce(existing.shop_name, excluded.shop_name),
        shop_address = coalesce(existing.shop_address, excluded.shop_address);

  UPDATE public.profiles
     SET full_name = v_full_name,
         shop_name = v_shop_name,
         shop_id = v_shop_id,
         phone = v_phone,
         requested_role = v_requested_role
   WHERE id = auth.uid() AND status = 'pending'
     AND shop_name IS NULL AND requested_role IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Регистрацию Google нельзя изменить' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_google_registration(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_google_registration(text, text, text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
