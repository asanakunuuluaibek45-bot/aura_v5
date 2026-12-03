BEGIN;
SET LOCAL lock_timeout = '5s';

-- A QR label keeps the original branch number after a transfer. Permit that
-- label in the destination only when this exact product was received there.
CREATE OR REPLACE FUNCTION public.is_received_branch_product_qr(
  _sku text,
  _qr_shop_seq_id integer
) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_active_shop_id uuid := public.current_shop_id();
  v_business_id uuid;
  v_sku text := upper(btrim(_sku));
BEGIN
  IF auth.uid() IS NULL
     OR NOT public.is_approved()
     OR v_active_shop_id IS NULL
     OR NOT public.has_branch_access(v_active_shop_id) THEN
    RAISE EXCEPTION 'Нет доступа к активному филиалу' USING ERRCODE = '42501';
  END IF;

  IF v_sku !~ '^[A-Z]{2}[0-9]{1,8}$'
     OR _qr_shop_seq_id IS NULL
     OR _qr_shop_seq_id <= 0 THEN
    RETURN false;
  END IF;

  SELECT s.business_id
    INTO v_business_id
    FROM public.shop_settings AS s
   WHERE s.shop_id = v_active_shop_id;
  IF v_business_id IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
      FROM public.products AS p
      JOIN public.shop_settings AS origin
        ON origin.business_id = p.business_id
       AND origin.shop_id = p.shop_id
      JOIN public.branch_transfer_items AS i
        ON i.product_id = p.id
       AND i.business_id = p.business_id
       AND i.qr_shop_id = p.shop_id
      JOIN public.branch_transfers AS t
        ON t.id = i.transfer_id
       AND t.business_id = i.business_id
     WHERE p.business_id = v_business_id
       AND p.current_location_shop_id = v_active_shop_id
       AND p.status::text = 'in_stock'
       AND p.deleted_at IS NULL
       AND upper(btrim(p.sku)) = v_sku
       AND origin.seq_id = _qr_shop_seq_id
       AND i.status = 'received'
       AND t.destination_shop_id = v_active_shop_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.is_received_branch_product_qr(text, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_received_branch_product_qr(text, integer)
  TO authenticated;

-- The transfer dialog can search received/in-transit items by their actual
-- weight without exposing any purchase or sale amounts.
DO $patch$
DECLARE
  v_definition text;
  v_old_field text := $old$'product_name', p.name,$old$;
  v_new_field text := $new$'product_name', p.name, 'weight', p.weight,$new$;
BEGIN
  v_definition := pg_get_functiondef(
    'public.get_branch_transfer_details(uuid)'::regprocedure
  );
  IF (length(v_definition) - length(replace(v_definition, v_old_field, '')))
       / length(v_old_field) <> 1 THEN
    RAISE EXCEPTION
      'get_branch_transfer_details changed; review transfer weight search';
  END IF;
  v_definition := replace(v_definition, v_old_field, v_new_field);
  EXECUTE v_definition;
END;
$patch$;

COMMIT;
