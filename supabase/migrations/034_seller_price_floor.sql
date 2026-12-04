-- Seller price floor and below-price sale notices.
-- The client controls the floor; checkout RPCs record violations instead of
-- rejecting sales, so both online and offline retries remain conflict-free.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.shop_settings
  ADD COLUMN IF NOT EXISTS seller_discount_below_visible_percent numeric(5,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'shop_settings_seller_discount_below_visible_percent_check'
      AND conrelid = 'public.shop_settings'::regclass
  ) THEN
    ALTER TABLE public.shop_settings
      ADD CONSTRAINT shop_settings_seller_discount_below_visible_percent_check
      CHECK (seller_discount_below_visible_percent BETWEEN 0 AND 100);
  END IF;
END;
$$;

ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS price_below_min_flag boolean NOT NULL DEFAULT false;

DO $$
DECLARE
  v_definition text := pg_get_functiondef(
    'public.commit_offline_sale(text,jsonb)'::regprocedure
  );
  v_old text;
  v_new text;
  v_declare_position integer;
  v_begin_position integer;
  v_declaration_block text;
BEGIN
  -- Normalize line endings: functions saved from Windows editors contain CRLF.
  v_definition := replace(v_definition, E'\r\n', E'\n');
  v_declare_position := position('DECLARE' IN v_definition);
  IF v_declare_position = 0 THEN
    RAISE EXCEPTION 'commit_offline_sale DECLARE block not found; review migration 034';
  END IF;
  v_begin_position := position(
    'BEGIN' IN substring(v_definition FROM v_declare_position + length('DECLARE'))
  );
  IF v_begin_position = 0 THEN
    RAISE EXCEPTION 'commit_offline_sale BEGIN block not found; review migration 034';
  END IF;
  v_begin_position := v_declare_position + length('DECLARE') + v_begin_position - 1;
  v_declaration_block := substring(
    v_definition
    FROM v_declare_position + length('DECLARE')
    FOR v_begin_position - (v_declare_position + length('DECLARE'))
  );
  v_new := '';
  IF v_declaration_block !~ '(^|[[:space:]])v_original_price[[:space:]]+numeric([;[:space:]]|$)' THEN
    v_new := v_new || E'  v_original_price numeric;\n';
  END IF;
  IF v_declaration_block !~ '(^|[[:space:]])v_min_price[[:space:]]+numeric([;[:space:]]|$)' THEN
    v_new := v_new || E'  v_min_price numeric;\n';
  END IF;
  IF v_declaration_block !~ '(^|[[:space:]])v_seller_discount_percent[[:space:]]+numeric([;[:space:]]|$)' THEN
    v_new := v_new || E'  v_seller_discount_percent numeric := 0;\n';
  END IF;
  IF v_declaration_block !~ '(^|[[:space:]])v_discount_total[[:space:]]+numeric([;[:space:]]|$)' THEN
    v_new := v_new || E'  v_discount_total numeric := 0;\n';
  END IF;
  IF v_declaration_block !~ '(^|[[:space:]])v_price_below_min_flag[[:space:]]+boolean([;[:space:]]|$)' THEN
    v_new := v_new || E'  v_price_below_min_flag boolean := false;\n';
  END IF;
  IF v_new <> '' THEN
    v_definition := overlay(
      v_definition PLACING v_new
      FROM v_begin_position FOR 0
    );
  END IF;

  -- Anchor on the validation loop itself (it starts with the scrap branch),
  -- not on its comment, which may be missing in the live function.
  v_old := E'  FOR v_item IN SELECT value FROM jsonb_array_elements(_sale->''items'')\n'
    || E'  LOOP\n'
    || E'    IF coalesce(v_item->>''kind'', ''product'') = ''scrap'' THEN';
  v_new := E'  SELECT least(100, greatest(0, coalesce(seller_discount_below_visible_percent, 0)))\n'
    || E'    INTO v_seller_discount_percent\n'
    || E'    FROM public.shop_settings\n'
    || E'   WHERE shop_id = v_shop_id;\n'
    || E'  v_seller_discount_percent := coalesce(v_seller_discount_percent, 0);\n\n'
    || v_old;
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'commit_offline_sale item validation changed; review migration 034';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := E'      v_price := round(v_price);\n'
    || E'      v_cost := v_price;\n'
    || E'      v_subtotal := v_subtotal + v_price;';
  v_new := E'      v_price := round(v_price);\n'
    || E'      v_original_price := greatest(v_price, coalesce(nullif(v_item->>''original_price'', '''')::numeric, v_price));\n'
    || E'      v_cost := v_price;\n'
    || E'      v_subtotal := v_subtotal + v_original_price;\n'
    || E'      v_discount_total := v_discount_total + (v_original_price - v_price);';
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'commit_offline_sale scrap pricing changed; review migration 034';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := E'          ''price'', v_price,\n'
    || E'          ''cost'', v_cost';
  v_new := E'          ''price'', v_price,\n'
    || E'          ''original_price'', v_original_price,\n'
    || E'          ''min_price'', NULL,\n'
    || E'          ''line_discount'', v_original_price - v_price,\n'
    || E'          ''cost'', v_cost';
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'commit_offline_sale scrap item serialization changed; review migration 034';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := E'    v_price := round(v_price);\n\n'
    || E'    v_cost := coalesce(v_product.purchase_price, 0);\n'
    || E'    v_subtotal := v_subtotal + v_price;';
  v_new := E'    v_price := round(v_price);\n'
    || E'    v_original_price := greatest(v_price, coalesce(nullif(v_item->>''original_price'', '''')::numeric, v_price));\n'
    || E'    v_min_price := ceil(\n'
    || E'      coalesce(v_product.purchase_price_visible, v_product.purchase_price, 0)\n'
    || E'      * (1 - v_seller_discount_percent / 100)\n'
    || E'    );\n'
    || E'    IF v_price < v_min_price THEN\n'
    || E'      v_price_below_min_flag := true;\n'
    || E'    END IF;\n\n'
    || E'    v_cost := coalesce(v_product.purchase_price, 0);\n'
    || E'    v_subtotal := v_subtotal + v_original_price;\n'
    || E'    v_discount_total := v_discount_total + (v_original_price - v_price);';
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'commit_offline_sale product pricing changed; review migration 034';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := E'        ''price'', v_price,\n'
    || E'        ''price_per_gram'', CASE';
  v_new := E'        ''price'', v_price,\n'
    || E'        ''original_price'', v_original_price,\n'
    || E'        ''min_price'', v_min_price,\n'
    || E'        ''line_discount'', v_original_price - v_price,\n'
    || E'        ''price_per_gram'', CASE';
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'commit_offline_sale product item serialization changed; review migration 034';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := E'  IF v_bonus_used < 0\n'
    || E'     OR v_bonus_used > v_subtotal\n'
    || E'     OR v_bonus_used > coalesce(v_profile.bonus_points, 0) THEN';
  v_new := E'  IF v_bonus_used < 0\n'
    || E'     OR v_bonus_used > greatest(0, v_subtotal - v_discount_total)\n'
    || E'     OR v_bonus_used > coalesce(v_profile.bonus_points, 0) THEN';
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'commit_offline_sale bonus validation changed; review migration 034';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := '  v_total := greatest(0, v_subtotal - v_bonus_used);';
  v_new := '  v_total := greatest(0, v_subtotal - v_discount_total - v_bonus_used);';
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'commit_offline_sale total calculation changed; review migration 034';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := E'    subtotal, discount, total, cost_total, profit, bonus_earned,\n'
    || E'    bonus_used, items, created_at, client_op_id, credit_balance\n'
    || E'  ) VALUES (';
  IF position(v_old IN v_definition) > 0 THEN
    v_new := E'    subtotal, discount, total, cost_total, profit, bonus_earned,\n'
      || E'    bonus_used, items, created_at, client_op_id, credit_balance,\n'
      || E'    price_below_min_flag\n'
      || E'  ) VALUES (';
    v_definition := replace(v_definition, v_old, v_new);

    v_old := E'    v_subtotal, 0, v_total, v_cost_total, v_total - v_cost_total, v_bonus_earned,\n'
      || E'    v_bonus_used, v_validated_items, v_created_at, _client_op_id,\n'
      || E'    CASE WHEN v_payment_method = ''credit'' THEN v_total ELSE 0 END\n'
      || E'  );';
    v_new := E'    v_subtotal, v_discount_total, v_total, v_cost_total, v_total - v_cost_total, v_bonus_earned,\n'
      || E'    v_bonus_used, v_validated_items, v_created_at, _client_op_id,\n'
      || E'    CASE WHEN v_payment_method = ''credit'' THEN v_total ELSE 0 END,\n'
      || E'    v_price_below_min_flag\n'
      || E'  );';
  ELSE
    v_old := E'    subtotal, discount, total, cost_total, profit, bonus_earned,\n'
      || E'    bonus_used, items, created_at, client_op_id\n'
      || E'  ) VALUES (';
    v_new := E'    subtotal, discount, total, cost_total, profit, bonus_earned,\n'
      || E'    bonus_used, items, created_at, client_op_id, price_below_min_flag\n'
      || E'  ) VALUES (';
    IF position(v_old IN v_definition) = 0 THEN
      RAISE EXCEPTION 'commit_offline_sale sales insert columns changed; review migration 034';
    END IF;
    v_definition := replace(v_definition, v_old, v_new);

    v_old := E'    v_subtotal, 0, v_total, v_cost_total, v_total - v_cost_total, v_bonus_earned,\n'
      || E'    v_bonus_used, v_validated_items, v_created_at, _client_op_id\n'
      || E'  );';
    v_new := E'    v_subtotal, v_discount_total, v_total, v_cost_total, v_total - v_cost_total, v_bonus_earned,\n'
      || E'    v_bonus_used, v_validated_items, v_created_at, _client_op_id,\n'
      || E'    v_price_below_min_flag\n'
      || E'  );';
  END IF;

  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'commit_offline_sale sales insert values changed; review migration 034';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := E'  );\n\n'
    || E'  IF v_customer_id IS NOT NULL THEN';
  v_new := E'  );\n\n'
    || E'  -- Notify each approved store admin once per affected product line.\n'
    || E'  FOR v_item IN SELECT value FROM jsonb_array_elements(v_validated_items)\n'
    || E'  LOOP\n'
    || E'    IF coalesce(v_item->>''kind'', ''product'') <> ''scrap''\n'
    || E'       AND (\n'
    || E'         coalesce((v_item->>''price'')::numeric, 0) < coalesce((v_item->>''min_price'')::numeric, 0)\n'
    || E'         OR coalesce((v_item->>''price'')::numeric, 0) < coalesce((v_item->>''cost'')::numeric, 0)\n'
    || E'       ) THEN\n'
    || E'      INSERT INTO public.store_notifications (\n'
    || E'        shop_id, recipient_profile_id, created_by, title, message\n'
    || E'      )\n'
    || E'      SELECT v_shop_id, admin_profile.id, v_user_id,\n'
    || E'        ''Контроль цены продажи'',\n'
    || E'        left(format(\n'
    || E'          ''Товар: %s\nПродавец: %s\nЦена продажи: %s сом\nМинимальная цена: %s сом\nФактическая закупочная цена: %s сом\nЧек: %s'',\n'
    || E'          coalesce(v_item->>''name'', ''Товар''),\n'
    || E'          coalesce(v_profile.full_name, ''Без имени''),\n'
    || E'          coalesce(v_item->>''price'', ''0''),\n'
    || E'          coalesce(v_item->>''min_price'', ''—''),\n'
    || E'          coalesce(v_item->>''cost'', ''0''),\n'
    || E'          left(v_sale_id::text, 8)\n'
    || E'        ), 3000)\n'
    || E'      FROM public.profiles AS admin_profile\n'
    || E'      WHERE admin_profile.shop_id = v_shop_id\n'
    || E'        AND admin_profile.role::text = ''admin''\n'
    || E'        AND admin_profile.status::text = ''approved'';\n'
    || E'    END IF;\n'
    || E'  END LOOP;\n\n'
    || E'  IF v_customer_id IS NOT NULL THEN';
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'commit_offline_sale notification insertion point changed; review migration 034';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  EXECUTE v_definition;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
