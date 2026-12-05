BEGIN;
SET LOCAL lock_timeout = '5s';

-- Shop owner and staff hierarchy.
--  * The first approved admin of a business is its owner.
--  * The owner approves and removes admins and sellers; nobody but a
--    super-admin can change or remove the owner.
--  * Other admins approve and remove sellers of their own shop only.
-- If the owner deletes their account, the earliest remaining approved admin
-- becomes the owner (owner_id is cleared and the fallback picks them).

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

UPDATE public.businesses AS b
   SET owner_id = (
     SELECT p.id FROM public.profiles AS p
     WHERE p.business_id = b.id AND p.role::text = 'admin' AND p.status::text = 'approved'
     ORDER BY p.created_at ASC, p.id ASC
     LIMIT 1
   )
 WHERE b.owner_id IS NULL;

CREATE OR REPLACE FUNCTION public.business_owner_id(_business_id uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(
    (SELECT b.owner_id FROM public.businesses AS b
      JOIN public.profiles AS o ON o.id = b.owner_id
      WHERE b.id = _business_id
        AND o.business_id = _business_id
        AND o.role::text = 'admin' AND o.status::text = 'approved'),
    (SELECT p.id FROM public.profiles AS p
      WHERE p.business_id = _business_id
        AND p.role::text = 'admin' AND p.status::text = 'approved'
      ORDER BY p.created_at ASC, p.id ASC
      LIMIT 1)
  );
$$;
REVOKE ALL ON FUNCTION public.business_owner_id(uuid) FROM PUBLIC, anon, authenticated;

-- Client-facing: the owner of the caller's own business only.
CREATE OR REPLACE FUNCTION public.my_business_owner_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.business_owner_id(p.business_id)
  FROM public.profiles AS p
  WHERE p.id = auth.uid() AND p.business_id IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.my_business_owner_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_business_owner_id() TO authenticated;

CREATE OR REPLACE FUNCTION public.is_business_owner()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles AS p
    WHERE p.id = auth.uid()
      AND p.business_id IS NOT NULL
      AND public.business_owner_id(p.business_id) = p.id
  );
$$;
REVOKE ALL ON FUNCTION public.is_business_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_business_owner() TO authenticated;

CREATE OR REPLACE FUNCTION public.my_business_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.business_id FROM public.profiles AS p WHERE p.id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.my_business_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_business_id() TO authenticated;

-- The owner sees pending requests of every branch (RLS shows only the active one).
CREATE OR REPLACE FUNCTION public.owner_list_pending_requests()
RETURNS SETOF public.profiles
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.* FROM public.profiles AS p
  WHERE public.is_business_owner()
    AND p.business_id = public.my_business_id()
    AND p.status::text = 'pending'
  ORDER BY p.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.owner_list_pending_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_list_pending_requests() TO authenticated;

-- A pending user may set their own role/status only while their whole
-- business has no approved member (a brand-new shop). Joining an existing
-- shop or branch by name always needs approval by the owner or super-admin.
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
    where status = 'approved' and id <> old.id
      and (shop_id = old.shop_id
           or (old.business_id is not null and business_id = old.business_id))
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

-- Record the owner the first time a business gets an approved admin.
CREATE OR REPLACE FUNCTION public.assign_business_owner()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.business_id IS NOT NULL
     AND NEW.role::text = 'admin' AND NEW.status::text = 'approved' THEN
    UPDATE public.businesses
       SET owner_id = public.business_owner_id(NEW.business_id)
     WHERE id = NEW.business_id
       AND owner_id IS NULL;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.assign_business_owner() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS assign_business_owner ON public.profiles;
CREATE TRIGGER assign_business_owner
  AFTER INSERT OR UPDATE OF status, role, business_id ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.assign_business_owner();

-- Enforce the hierarchy on every role/status change, including direct table
-- updates allowed by the "admin manages shop" policy.
CREATE OR REPLACE FUNCTION public.guard_shop_staff_hierarchy()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_owner uuid;
BEGIN
  -- Service role, sign-up triggers and super-admins are not restricted here.
  IF v_actor IS NULL OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.role IS NOT DISTINCT FROM OLD.role AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;
  -- Platform roles are granted only by a super-admin, never by oneself.
  IF OLD.role::text = 'super_admin' OR NEW.role::text = 'super_admin' THEN
    RAISE EXCEPTION 'Роль супер-администратора назначает только платформа' USING errcode = '42501';
  END IF;

  v_owner := public.business_owner_id(OLD.business_id);
  IF OLD.id = v_owner AND v_actor <> OLD.id THEN
    RAISE EXCEPTION 'Владельца магазина может изменить только он сам' USING errcode = '42501';
  END IF;
  IF v_actor <> OLD.id
     AND (OLD.role::text = 'admin' OR NEW.role::text = 'admin'
          OR (OLD.status::text = 'pending' AND OLD.requested_role = 'admin'))
     AND v_actor IS DISTINCT FROM v_owner THEN
    RAISE EXCEPTION 'Назначать и снимать администраторов может только владелец магазина'
      USING errcode = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_shop_staff_hierarchy() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_shop_staff_hierarchy ON public.profiles;
CREATE TRIGGER guard_shop_staff_hierarchy
  BEFORE UPDATE OF role, status ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_shop_staff_hierarchy();

-- Shop admins review access requests for their own shop.
CREATE OR REPLACE FUNCTION public.shop_review_member(
  _profile_id uuid,
  _approve boolean,
  _role text DEFAULT 'seller'
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_shop_id uuid := public.current_shop_id();
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_shop_admin() OR v_shop_id IS NULL THEN
    RAISE EXCEPTION 'Только администратор магазина может рассматривать заявки' USING errcode = '42501';
  END IF;
  IF _profile_id IS NULL OR _approve IS NULL THEN
    RAISE EXCEPTION 'Укажите заявку и решение' USING errcode = '22023';
  END IF;
  IF _approve AND coalesce(_role, '') NOT IN ('admin', 'seller') THEN
    RAISE EXCEPTION 'Недопустимая роль' USING errcode = '22023';
  END IF;
  -- Admins review their own shop; the owner reviews every branch of the business.
  PERFORM 1 FROM public.profiles AS p
   WHERE p.id = _profile_id AND p.status::text = 'pending'
     AND (p.shop_id = v_shop_id
          OR (public.is_business_owner() AND p.business_id = public.my_business_id()))
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Заявка не найдена или уже обработана' USING errcode = 'P0002';
  END IF;
  IF ((_approve AND _role = 'admin')
      OR EXISTS (SELECT 1 FROM public.profiles AS p WHERE p.id = _profile_id AND p.requested_role = 'admin'))
     AND NOT public.is_business_owner() THEN
    RAISE EXCEPTION 'Заявки администраторов рассматривает только владелец магазина' USING errcode = '42501';
  END IF;

  IF _approve THEN
    UPDATE public.profiles
       SET status = 'approved', role = _role::public.app_role,
           manager_id = CASE WHEN _role = 'seller' THEN auth.uid() ELSE NULL END
     WHERE id = _profile_id;
  ELSE
    UPDATE public.profiles SET status = 'rejected', role = NULL WHERE id = _profile_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.shop_review_member(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shop_review_member(uuid, boolean, text) TO authenticated;

-- Remove a member from the shop WITHOUT deleting their account: deleting
-- the Auth user would cascade-delete their sales, products and cash records.
-- The member loses access (status rejected, no role, no branch access) and
-- can still delete their own account themselves.
CREATE OR REPLACE FUNCTION public.shop_remove_member(_profile_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_target record;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Требуется вход в систему' USING errcode = '42501';
  END IF;
  IF _profile_id IS NULL OR _profile_id = auth.uid() THEN
    RAISE EXCEPTION 'Чтобы удалить себя, используйте «Удалить аккаунт»' USING errcode = '22023';
  END IF;
  SELECT p.id, p.shop_id, p.business_id, p.role::text AS role
    INTO v_target
  FROM public.profiles AS p WHERE p.id = _profile_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Сотрудник не найден' USING errcode = 'P0002';
  END IF;
  IF v_target.role = 'super_admin' THEN
    RAISE EXCEPTION 'Супер-администратора нельзя удалить из магазина' USING errcode = '42501';
  END IF;
  IF NOT public.is_super_admin() THEN
    IF NOT public.is_shop_admin()
       OR (v_target.shop_id IS DISTINCT FROM public.current_shop_id()
           AND NOT (public.is_business_owner() AND v_target.business_id = public.my_business_id())) THEN
      RAISE EXCEPTION 'Можно удалять только сотрудников своего магазина' USING errcode = '42501';
    END IF;
    IF v_target.id = public.business_owner_id(v_target.business_id) THEN
      RAISE EXCEPTION 'Владельца магазина удалить нельзя' USING errcode = '42501';
    END IF;
    IF v_target.role = 'admin' AND NOT public.is_business_owner() THEN
      RAISE EXCEPTION 'Удалять администраторов может только владелец магазина' USING errcode = '42501';
    END IF;
  END IF;

  UPDATE public.profiles
     SET status = 'rejected', role = NULL, manager_id = NULL
   WHERE id = _profile_id;
  DELETE FROM public.profile_branch_access WHERE profile_id = _profile_id;
END;
$$;
REVOKE ALL ON FUNCTION public.shop_remove_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shop_remove_member(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
