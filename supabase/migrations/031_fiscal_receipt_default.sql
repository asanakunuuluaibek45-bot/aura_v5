BEGIN;
SET LOCAL lock_timeout = '5s';

-- Make fiscal the default for existing and newly created shops.
ALTER TABLE public.shop_settings
  ADD COLUMN IF NOT EXISTS default_receipt_type text NOT NULL DEFAULT 'fiscal';

ALTER TABLE public.shop_settings
  ALTER COLUMN default_receipt_type SET DEFAULT 'fiscal';

-- Shops that still have the original baseline setting should start fiscal.
-- Preserve an explicit non-fiscal choice.
UPDATE public.shop_settings
   SET default_receipt_type = 'fiscal'
 WHERE default_receipt_type IS NULL
    OR default_receipt_type = 'ask';

COMMIT;

NOTIFY pgrst, 'reload schema';
