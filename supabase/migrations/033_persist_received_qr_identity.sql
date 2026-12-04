BEGIN;
SET LOCAL lock_timeout = '5s';

-- Persist both halves of a transferred label identity on the product itself:
-- its original QR branch number and the branch that accepted the transfer.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS qr_origin_shop_seq_id integer
    CHECK (qr_origin_shop_seq_id IS NULL OR qr_origin_shop_seq_id > 0),
  ADD COLUMN IF NOT EXISTS qr_accepted_at_shop_id uuid;

-- Backfill products already accepted by their current physical branch.
UPDATE public.products AS p
   SET qr_origin_shop_seq_id = (
         SELECT origin.seq_id
           FROM public.branch_transfer_items AS i
           JOIN public.branch_transfers AS t
             ON t.id = i.transfer_id AND t.business_id = i.business_id
           JOIN public.shop_settings AS origin
             ON origin.business_id = i.business_id AND origin.shop_id = i.qr_shop_id
          WHERE i.product_id = p.id
            AND i.business_id = p.business_id
            AND i.status = 'received'
            AND t.destination_shop_id = p.current_location_shop_id
            AND i.qr_shop_id = p.shop_id
          ORDER BY i.received_at DESC NULLS LAST, i.created_at DESC
          LIMIT 1
       ),
       qr_accepted_at_shop_id = p.current_location_shop_id
 WHERE p.deleted_at IS NULL
   AND EXISTS (
         SELECT 1
           FROM public.branch_transfer_items AS i
           JOIN public.branch_transfers AS t
             ON t.id = i.transfer_id AND t.business_id = i.business_id
          WHERE i.product_id = p.id
            AND i.business_id = p.business_id
            AND i.status = 'received'
            AND t.destination_shop_id = p.current_location_shop_id
            AND i.qr_shop_id = p.shop_id
       );

CREATE OR REPLACE FUNCTION public.persist_received_product_qr_identity()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'received' AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE public.products AS p
       SET qr_origin_shop_seq_id = origin.seq_id,
           qr_accepted_at_shop_id = transfer.destination_shop_id
      FROM public.branch_transfers AS transfer
      JOIN public.shop_settings AS origin
        ON origin.business_id = transfer.business_id
       AND origin.shop_id = NEW.qr_shop_id
     WHERE transfer.id = NEW.transfer_id
       AND transfer.business_id = NEW.business_id
       AND p.id = NEW.product_id
       AND p.business_id = NEW.business_id
       AND p.shop_id = NEW.qr_shop_id
       AND p.current_location_shop_id = transfer.destination_shop_id
       AND p.deleted_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.persist_received_product_qr_identity()
  FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS branch_transfer_items_persist_received_qr_identity
  ON public.branch_transfer_items;
CREATE TRIGGER branch_transfer_items_persist_received_qr_identity
  AFTER UPDATE OF status ON public.branch_transfer_items
  FOR EACH ROW
  EXECUTE FUNCTION public.persist_received_product_qr_identity();

COMMENT ON COLUMN public.products.qr_origin_shop_seq_id IS
  'Numeric shop ID encoded in the immutable original QR label; synced for offline validation.';
COMMENT ON COLUMN public.products.qr_accepted_at_shop_id IS
  'Branch that last accepted this product by transfer; paired with current_location_shop_id for offline QR validation.';

NOTIFY pgrst, 'reload schema';
COMMIT;
