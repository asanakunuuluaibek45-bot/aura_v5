-- Seller permissions granted by the shop admin in the cabinet.
-- Defaults are false, so existing sellers keep today's behaviour until the
-- admin enables a permission.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS can_manage_wholesale_price boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_add_products boolean NOT NULL DEFAULT false;

-- Same as before, plus: a seller must not grant themselves permissions
-- through the "profiles: update own" policy.
CREATE OR REPLACE FUNCTION public.guard_profile_privileges() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if public.is_shop_admin() then
    return new;
  end if;
  if old.status = 'pending' and not exists (
    select 1 from public.profiles
    where shop_id = old.shop_id and status = 'approved' and id <> old.id
  ) then
    return new;
  end if;
  new.role         := old.role;
  new.status       := old.status;
  new.shop_id      := old.shop_id;
  new.bonus_points := old.bonus_points;
  new.can_manage_wholesale_price := old.can_manage_wholesale_price;
  new.can_add_products           := old.can_add_products;
  return new;
end $$;

CREATE OR REPLACE FUNCTION public.set_seller_permissions(
  _user_id uuid,
  _can_manage_wholesale_price boolean,
  _can_add_products boolean
) RETURNS public.profiles
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_profile public.profiles;
  v_add boolean := coalesce(_can_add_products, false);
  -- The wholesale price is required on every product, so adding products
  -- implies access to it.
  v_wholesale boolean := coalesce(_can_manage_wholesale_price, false) or v_add;
begin
  if not public.is_shop_admin() then
    raise exception 'Права продавца может менять только администратор' using errcode = '42501';
  end if;
  update public.profiles
     set can_manage_wholesale_price = v_wholesale,
         can_add_products = v_add
   where id = _user_id
     and shop_id = public.current_shop_id()
     and role = 'seller'
  returning * into v_profile;
  if v_profile.id is null then
    raise exception 'Продавец не найден' using errcode = 'P0002';
  end if;
  return v_profile;
end $$;

REVOKE ALL ON FUNCTION public.set_seller_permissions(uuid, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_seller_permissions(uuid, boolean, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
