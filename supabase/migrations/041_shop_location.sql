-- 041: optional map point (2GIS) for a shop.
--
-- Owners can pin the shop on the map wherever they enter its address: email
-- sign-up (user metadata shop_lat/shop_lng), Google/Telegram profile completion
-- and the cabinet. The point is optional; the address stays required. Public
-- pages read the columns through the existing "shop_settings: public read" policy,
-- exactly like shop_address. Builds on 027 and 037; function bodies repeat 037/027
-- with only the location added, and keep SECURITY DEFINER and search_path.

BEGIN;

ALTER TABLE public.shop_settings
  ADD COLUMN IF NOT EXISTS shop_lat double precision,
  ADD COLUMN IF NOT EXISTS shop_lng double precision;

ALTER TABLE public.shop_settings DROP CONSTRAINT IF EXISTS shop_settings_location_check;
ALTER TABLE public.shop_settings ADD CONSTRAINT shop_settings_location_check CHECK (
  (shop_lat IS NULL AND shop_lng IS NULL)
  OR (shop_lat IS NOT NULL AND shop_lng IS NOT NULL
      AND shop_lat BETWEEN -90 AND 90 AND shop_lng BETWEEN -180 AND 180)
);

CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_shop_name text := nullif(btrim(new.raw_user_meta_data ->> 'shop_name'), '');
  v_shop_address text := nullif(btrim(new.raw_user_meta_data ->> 'shop_address'), '');
  v_lat_text text := new.raw_user_meta_data ->> 'shop_lat';
  v_lng_text text := new.raw_user_meta_data ->> 'shop_lng';
  v_shop_lat double precision;
  v_shop_lng double precision;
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
    -- The point is optional: a malformed one is dropped instead of failing sign-up.
    IF v_lat_text ~ '^-?[0-9]{1,3}(\.[0-9]{1,15})?$' AND v_lng_text ~ '^-?[0-9]{1,3}(\.[0-9]{1,15})?$' THEN
      v_shop_lat := v_lat_text::double precision;
      v_shop_lng := v_lng_text::double precision;
      IF NOT (v_shop_lat BETWEEN -90 AND 90 AND v_shop_lng BETWEEN -180 AND 180) THEN
        v_shop_lat := NULL;
        v_shop_lng := NULL;
      END IF;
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
    -- Like the address, a sign-up into an existing shop never moves its point.
    INSERT INTO public.shop_settings AS existing (shop_id, shop_name, shop_address, shop_lat, shop_lng)
    VALUES (v_shop_id, v_shop_name, v_shop_address, v_shop_lat, v_shop_lng)
    ON CONFLICT (shop_id) DO UPDATE
      SET shop_name = coalesce(existing.shop_name, excluded.shop_name),
          shop_address = coalesce(existing.shop_address, excluded.shop_address),
          shop_lat = CASE WHEN existing.shop_lat IS NULL THEN excluded.shop_lat ELSE existing.shop_lat END,
          shop_lng = CASE WHEN existing.shop_lat IS NULL THEN excluded.shop_lng ELSE existing.shop_lng END;
  END IF;
  RETURN new;
END;
$$;

-- New trailing parameters change the signature; drop the old one so PostgREST
-- never sees two overloads that match the same call.
DROP FUNCTION IF EXISTS public.complete_google_registration(text, text, text, text, text);
CREATE OR REPLACE FUNCTION public.complete_google_registration(
  _full_name text,
  _shop_name text,
  _shop_address text,
  _phone text DEFAULT NULL,
  _requested_role text DEFAULT 'seller',
  _shop_lat double precision DEFAULT NULL,
  _shop_lng double precision DEFAULT NULL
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
  IF (_shop_lat IS NULL) <> (_shop_lng IS NULL)
     OR (_shop_lat IS NOT NULL AND NOT (_shop_lat BETWEEN -90 AND 90 AND _shop_lng BETWEEN -180 AND 180)) THEN
    RAISE EXCEPTION 'Некорректная точка магазина на карте' USING ERRCODE = '22023';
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

  INSERT INTO public.shop_settings AS existing (shop_id, shop_name, shop_address, shop_lat, shop_lng)
  VALUES (v_shop_id, v_shop_name, v_shop_address, _shop_lat, _shop_lng)
  ON CONFLICT (shop_id) DO UPDATE
    SET shop_name = coalesce(existing.shop_name, excluded.shop_name),
        shop_address = coalesce(existing.shop_address, excluded.shop_address),
        shop_lat = CASE WHEN existing.shop_lat IS NULL THEN excluded.shop_lat ELSE existing.shop_lat END,
        shop_lng = CASE WHEN existing.shop_lat IS NULL THEN excluded.shop_lng ELSE existing.shop_lng END;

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
REVOKE ALL ON FUNCTION public.complete_google_registration(text, text, text, text, text, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_google_registration(text, text, text, text, text, double precision, double precision) TO authenticated;

-- Only the approved business admin may update their own contact and current
-- branch address and map point. A save without a point clears it.
DROP FUNCTION IF EXISTS public.save_active_shop_admin_profile(text, text, text);
CREATE OR REPLACE FUNCTION public.save_active_shop_admin_profile(
  _full_name text,
  _phone text,
  _shop_address text,
  _shop_lat double precision DEFAULT NULL,
  _shop_lng double precision DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_business_id uuid;
  v_shop_id uuid := public.current_shop_id();
  v_full_name text := nullif(pg_catalog.btrim(coalesce(_full_name, '')), '');
  v_phone text := nullif(pg_catalog.btrim(coalesce(_phone, '')), '');
  v_shop_address text := nullif(pg_catalog.btrim(coalesce(_shop_address, '')), '');
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Требуется вход в систему' USING ERRCODE = '42501';
  END IF;
  SELECT p.business_id INTO v_business_id
    FROM public.profiles AS p
   WHERE p.id = v_user_id AND p.status::text = 'approved' AND p.role::text = 'admin';
  IF NOT FOUND OR v_business_id IS NULL THEN
    RAISE EXCEPTION 'Только одобренный администратор бизнеса может менять эти данные' USING ERRCODE = '42501';
  END IF;
  IF v_full_name IS NULL OR pg_catalog.char_length(v_full_name) > 160 THEN
    RAISE EXCEPTION 'Укажите имя длиной до 160 символов' USING ERRCODE = '22023';
  END IF;
  IF v_phone IS NOT NULL AND pg_catalog.char_length(v_phone) > 50 THEN
    RAISE EXCEPTION 'Телефон не должен превышать 50 символов' USING ERRCODE = '22023';
  END IF;
  IF v_shop_address IS NULL OR pg_catalog.char_length(v_shop_address) > 240 THEN
    RAISE EXCEPTION 'Укажите адрес магазина длиной до 240 символов' USING ERRCODE = '22023';
  END IF;
  IF (_shop_lat IS NULL) <> (_shop_lng IS NULL)
     OR (_shop_lat IS NOT NULL AND NOT (_shop_lat BETWEEN -90 AND 90 AND _shop_lng BETWEEN -180 AND 180)) THEN
    RAISE EXCEPTION 'Некорректная точка магазина на карте' USING ERRCODE = '22023';
  END IF;
  IF v_shop_id IS NULL OR NOT public.has_branch_access(v_shop_id)
     OR NOT public.is_business_admin(v_business_id)
     OR NOT EXISTS (
       SELECT 1 FROM public.shop_settings AS s
        WHERE s.shop_id = v_shop_id AND s.business_id = v_business_id
     ) THEN
    RAISE EXCEPTION 'Не удалось подтвердить доступ к активному магазину' USING ERRCODE = '42501';
  END IF;

  UPDATE public.profiles SET full_name = v_full_name, phone = v_phone WHERE id = v_user_id;
  UPDATE public.shop_settings
     SET shop_address = v_shop_address,
         shop_lat = _shop_lat,
         shop_lng = _shop_lng,
         updated_at = pg_catalog.now()
   WHERE shop_id = v_shop_id AND business_id = v_business_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Не удалось сохранить адрес активного магазина' USING ERRCODE = 'P0002';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.save_active_shop_admin_profile(text, text, text, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_active_shop_admin_profile(text, text, text, double precision, double precision) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
