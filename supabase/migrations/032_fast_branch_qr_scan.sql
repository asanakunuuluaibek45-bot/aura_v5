BEGIN;
SET LOCAL lock_timeout = '5s';

-- These QR checks normalize the SKU inside the predicate, so the existing
-- (shop_id, sku) index cannot serve them. Keep current inventory indexed.
CREATE INDEX IF NOT EXISTS products_location_normalized_sku_scan_idx
  ON public.products (
    business_id,
    current_location_shop_id,
    (upper(btrim(sku)))
  )
  WHERE deleted_at IS NULL;

-- Received-label validation starts from the exact product and checks its
-- receipt record; do not scan every historical transfer item for each QR.
CREATE INDEX IF NOT EXISTS branch_transfer_items_received_qr_idx
  ON public.branch_transfer_items (product_id, business_id, qr_shop_id, transfer_id)
  WHERE status = 'received';

CREATE INDEX IF NOT EXISTS branch_transfer_items_in_transit_scan_idx
  ON public.branch_transfer_items (transfer_id, product_id)
  WHERE status = 'in_transit';

-- Return up to two authorized matches. The caller can distinguish no match,
-- one exact product, and ambiguous SKU without a separate count query.
CREATE OR REPLACE FUNCTION public.resolve_branch_transfer_scan(
  _sku text,
  _qr_shop_seq_id integer,
  _transfer_id uuid DEFAULT NULL
)
RETURNS TABLE (
  product_id uuid,
  sku text,
  product_name text,
  item_status text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_active_shop_id uuid := public.current_shop_id();
  v_business_id uuid;
  v_transfer public.branch_transfers%ROWTYPE;
  v_sku text := upper(btrim(_sku));
BEGIN
  IF v_user_id IS NULL OR NOT public.is_approved() OR v_active_shop_id IS NULL
     OR NOT public.has_branch_access(v_active_shop_id) THEN
    RAISE EXCEPTION 'Нет доступа к активному филиалу' USING errcode = '42501';
  END IF;
  IF v_sku !~ '^[A-Z]{2}[0-9]{1,8}$'
     OR (_qr_shop_seq_id IS NOT NULL AND _qr_shop_seq_id <= 0) THEN
    RAISE EXCEPTION 'Некорректный QR-код товара' USING errcode = '22023';
  END IF;
  SELECT p.business_id INTO v_business_id
  FROM public.profiles AS p
  WHERE p.id = v_user_id AND p.status::text = 'approved';
  IF v_business_id IS NULL THEN
    RAISE EXCEPTION 'Профиль не подтверждён' USING errcode = '42501';
  END IF;

  IF _transfer_id IS NULL THEN
    RETURN QUERY
    SELECT p.id, p.sku, p.name, 'source_stock'::text
    FROM public.products AS p
    JOIN public.shop_settings AS origin
      ON origin.business_id = p.business_id AND origin.shop_id = p.shop_id
    WHERE p.business_id = v_business_id
      AND p.current_location_shop_id = v_active_shop_id
      AND p.status::text = 'in_stock'
      AND p.deleted_at IS NULL
      AND upper(btrim(p.sku)) = v_sku
      AND (_qr_shop_seq_id IS NULL OR origin.seq_id = _qr_shop_seq_id)
    ORDER BY p.id
    LIMIT 2;
    RETURN;
  END IF;

  SELECT t.* INTO v_transfer
  FROM public.branch_transfers AS t
  WHERE t.id = _transfer_id;
  IF NOT FOUND
     OR v_active_shop_id NOT IN (v_transfer.source_shop_id, v_transfer.destination_shop_id)
     OR NOT public.has_branch_access(v_active_shop_id) THEN
    RAISE EXCEPTION 'Нет доступа к этому перемещению' USING errcode = '42501';
  END IF;

  RETURN QUERY
  SELECT p.id, p.sku, p.name, i.status
  FROM public.branch_transfer_items AS i
  JOIN public.products AS p
    ON p.id = i.product_id AND p.business_id = i.business_id
  JOIN public.shop_settings AS origin
    ON origin.business_id = i.business_id AND origin.shop_id = i.qr_shop_id
  WHERE i.transfer_id = v_transfer.id
    AND i.business_id = v_transfer.business_id
    AND i.status = 'in_transit'
    AND p.current_location_shop_id = v_transfer.source_shop_id
    AND p.status::text = 'in_stock'
    AND p.deleted_at IS NULL
    AND upper(btrim(p.sku)) = v_sku
    AND (_qr_shop_seq_id IS NULL OR origin.seq_id = _qr_shop_seq_id)
  ORDER BY i.product_id
  LIMIT 2;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_branch_transfer_scan(text, integer, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_branch_transfer_scan(text, integer, uuid)
  TO authenticated;

COMMIT;
