-- Reset the visible per-shop product-unit counter without deleting its audit
-- history. Only future product-card events count after the reset timestamp.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.product_unit_counter_resets (
  shop_id uuid PRIMARY KEY
    REFERENCES public.shop_settings (shop_id) ON DELETE CASCADE,
  reset_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS product_unit_usage_shop_created_at_idx
  ON public.product_unit_usage (shop_id, created_at);

ALTER TABLE public.product_unit_counter_resets ENABLE ROW LEVEL SECURITY;

CREATE POLICY product_unit_counter_resets_read_own_shop
  ON public.product_unit_counter_resets
  FOR SELECT
  TO authenticated
  USING (
    shop_id = public.current_shop_id()
    AND public.is_approved()
  );

REVOKE ALL ON TABLE public.product_unit_counter_resets FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.product_unit_counter_resets TO authenticated;

CREATE OR REPLACE FUNCTION public.superadmin_list_product_units()
RETURNS TABLE (shop_id uuid, units_used bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: requires super_admin role'
      USING errcode = '42501';
  END IF;

  RETURN QUERY
  SELECT
    ss.shop_id,
    count(usage.product_id) FILTER (
      WHERE resets.reset_at IS NULL OR usage.created_at > resets.reset_at
    )::bigint AS units_used
  FROM public.shop_settings AS ss
  LEFT JOIN public.product_unit_counter_resets AS resets
    ON resets.shop_id = ss.shop_id
  LEFT JOIN public.product_unit_usage AS usage
    ON usage.shop_id = ss.shop_id
  GROUP BY ss.shop_id, resets.reset_at
  ORDER BY ss.shop_id;
END;
$$;

REVOKE ALL ON FUNCTION public.superadmin_list_product_units() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.superadmin_list_product_units() TO authenticated;

CREATE FUNCTION public.superadmin_reset_product_unit_counter(_shop_id uuid)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_reset_at timestamptz;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: requires super_admin role'
      USING errcode = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.shop_settings AS ss
    WHERE ss.shop_id = _shop_id
  ) THEN
    RAISE EXCEPTION 'Shop not found'
      USING errcode = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    WHERE profile.id = auth.uid()
      AND profile.role = 'super_admin'
      AND profile.shop_id = _shop_id
  ) THEN
    RAISE EXCEPTION 'The platform shop counter cannot be reset'
      USING errcode = '22023';
  END IF;

  INSERT INTO public.product_unit_counter_resets (shop_id, reset_at)
  VALUES (_shop_id, clock_timestamp())
  ON CONFLICT (shop_id) DO UPDATE
    SET reset_at = clock_timestamp()
  RETURNING reset_at INTO v_reset_at;

  RETURN v_reset_at;
END;
$$;

REVOKE ALL ON FUNCTION public.superadmin_reset_product_unit_counter(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.superadmin_reset_product_unit_counter(uuid) TO authenticated;

COMMIT;
