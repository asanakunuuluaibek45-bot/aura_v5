// Integration test for migration 036 (staff write lockdown + security audit log).
// Destructive: run ONLY against a fresh, empty, disposable database named
// aura_lockdown_test on a local test server (PGHOST/PGPORT/PGUSER). It loads
// supabase/schema.sql and migration 036, then acts as real employees through
// the `authenticated` role, the way PostgREST does.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

if (process.env.PGDATABASE !== "aura_lockdown_test") {
  throw new Error("Use a fresh disposable PGDATABASE=aura_lockdown_test only")
}

const supabaseDir = fileURLToPath(new URL("../supabase/", import.meta.url))
const business = "b0000000-0000-4000-8000-000000000001"
const shop = "11111111-1111-4111-8111-111111111111"
const admin = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const seller = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const sellerWholesale = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
const sellerAdd = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
const product = "10000000-0000-4000-8000-000000000001"
const perGramProduct = "10000000-0000-4000-8000-000000000002"
const zeroPriceProduct = "10000000-0000-4000-8000-000000000003"
const soldProduct = "10000000-0000-4000-8000-000000000004"
const deletableProduct = "10000000-0000-4000-8000-000000000005"
const sale = "50000000-0000-4000-8000-000000000001"
const cash = "c0000000-0000-4000-8000-000000000001"
const saleReturn = "60000000-0000-4000-8000-000000000001"

function psql(input, args = []) {
  return spawnSync("psql", ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", ...args], {
    input, env: process.env, encoding: "utf8", cwd: supabaseDir, maxBuffer: 16 * 1024 * 1024,
  })
}
function sql(query) {
  const result = psql(query)
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim()
}
/** Runs a statement as an employee, the way PostgREST does. */
function as(user, query) {
  const result = psql(`SET ROLE authenticated; SET request.jwt.claim.sub='${user}';\n${query}`)
  return { ok: result.status === 0, out: result.stdout.trim(), err: result.stderr }
}
function mustFail(user, query, pattern, label) {
  const result = as(user, query)
  assert.equal(result.ok, false, `${label}: expected an error, got success (${result.out})`)
  assert.match(result.err, pattern, `${label}: unexpected error ${result.err}`)
  pass(label)
}
function mustPass(user, query, label) {
  const result = as(user, query)
  assert.equal(result.ok, true, `${label}: ${result.err}`)
  pass(label)
  return result.out
}
function pass(text) { console.log(`PASS: ${text}`) }

// Refuse an application database, even one given the test name.
assert.equal(sql("SELECT count(*) FROM information_schema.tables WHERE table_schema='public'"), "0")

sql(`
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
  END $$;
  CREATE SCHEMA auth; CREATE SCHEMA storage;
  CREATE TABLE auth.users (id uuid PRIMARY KEY, email text,
    raw_user_meta_data jsonb DEFAULT '{}'::jsonb, raw_app_meta_data jsonb DEFAULT '{}'::jsonb,
    created_at timestamptz DEFAULT now());
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
  GRANT USAGE ON SCHEMA auth, storage, public TO anon, authenticated, service_role;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO anon, authenticated, service_role;
  CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean,
    file_size_limit bigint, allowed_mime_types text[],
    created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
  CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz DEFAULT now());
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE
    AS $$ SELECT string_to_array(name, '/') $$;
  -- Supabase grants table and function access to the API roles by default.
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
`)
// schema.sql does not include these migrations, but every live database has
// them; they change the sale RPCs (e.g. 006 makes commit_offline_sale
// SECURITY DEFINER). LOCKDOWN_BASE=schema tests a bare schema.sql install.
const liveOnlyMigrations = process.env.LOCKDOWN_BASE === "schema" ? [] : [
  "001_customer_credit_sales.sql", "002_customer_credit_due_dates.sql",
  "006_customer_debt_protection.sql", "007_#1_fiscal_receipts.sql",
  "008_#2_daily_sales_summary.sql", "009_#3_daily_summary_all_time.sql",
  "014_store_notifications.sql", "016_platform_admin_management.sql",
  "026_branch_creation_approval.sql", "027_admin_shop_profile_and_required_address.sql",
].map((name) => `migrations/${name}`)
for (const file of ["schema.sql", ...liveOnlyMigrations, "migrations/036_staff_write_lockdown.sql"]) {
  const result = psql("", ["-f", file])
  assert.equal(result.status, 0, `${file}: ${result.stderr}`)
}
pass(`schema.sql${liveOnlyMigrations.length ? " + live-only migrations" : ""} and migration 036 load`)
const rerun = psql("", ["-f", "migrations/036_staff_write_lockdown.sql"])
assert.equal(rerun.status, 0, `036 re-run: ${rerun.stderr}`)
pass("migration 036 can be re-applied")
// An earlier draft of 036 created the log without "subject"; re-applying must add it.
sql("ALTER TABLE public.security_audit_log DROP COLUMN subject")
const upgrade = psql("", ["-f", "migrations/036_staff_write_lockdown.sql"])
assert.equal(upgrade.status, 0, `036 upgrade: ${upgrade.stderr}`)
assert.equal(sql(`SELECT count(*) FROM information_schema.columns
  WHERE table_name = 'security_audit_log' AND column_name = 'subject'`), "1")
pass("re-applying 036 over its first draft adds the subject column")

// Fixture data, written as the owner with triggers off.
sql(`
  SET session_replication_role = replica;
  INSERT INTO public.businesses (id, business_name) VALUES ('${business}', 'Test business');
  INSERT INTO public.shop_settings (shop_id, business_id, shop_name) VALUES ('${shop}', '${business}', 'Shop');
  INSERT INTO auth.users (id) VALUES ('${admin}'), ('${seller}'), ('${sellerWholesale}'), ('${sellerAdd}');
  INSERT INTO public.profiles (id, full_name, shop_id, business_id, status, role,
                               can_manage_wholesale_price, can_add_products) VALUES
    ('${admin}', 'Админ', '${shop}', '${business}', 'approved', 'admin', false, false),
    ('${seller}', 'Продавец', '${shop}', '${business}', 'approved', 'seller', false, false),
    ('${sellerWholesale}', 'Продавец опт', '${shop}', '${business}', 'approved', 'seller', true, false),
    ('${sellerAdd}', 'Продавец товары', '${shop}', '${business}', 'approved', 'seller', false, true);
  INSERT INTO public.profile_branch_access (profile_id, business_id, shop_id)
    SELECT id, '${business}', '${shop}' FROM public.profiles;
  INSERT INTO public.products (id, shop_id, business_id, current_location_shop_id, created_by, name,
      weight, purchase_price, purchase_price_visible, price_per_gram_purchase_visible, sale_price, status) VALUES
    ('${product}', '${shop}', '${business}', '${shop}', '${admin}', 'Кольцо', 2, 1000, 1500, NULL, 1500, 'in_stock'),
    ('${perGramProduct}', '${shop}', '${business}', '${shop}', '${admin}', 'Цепь', 2, 1000, 1500, 750, 1500, 'in_stock'),
    ('${zeroPriceProduct}', '${shop}', '${business}', '${shop}', '${admin}', 'Серьги', 1, 0, 0, NULL, 0, 'in_stock'),
    ('${soldProduct}', '${shop}', '${business}', '${shop}', '${admin}', 'Браслет', 3, 2000, 3000, NULL, 3000, 'in_stock'),
    ('${deletableProduct}', '${shop}', '${business}', '${shop}', '${admin}', 'Кулон', 1, 500, 800, NULL, 800, 'in_stock');
  INSERT INTO public.sales (id, shop_id, seller_id, total, items) VALUES
    ('${sale}', '${shop}', '${seller}', 1500, '[]'::jsonb);
  INSERT INTO public.cash_operations (id, shop_id, created_by, type, amount, reason, source, amount_cash, amount_electronic)
    VALUES ('${cash}', '${shop}', '${admin}', 'income', 100000, 'Размен', 'cash', 100000, 0);
  INSERT INTO public.sale_returns (id, shop_id, sale_id, item_index, item_name, amount)
    VALUES ('${saleReturn}', '${shop}', '${sale}', 0, 'Кольцо', 1500);
`)

// --- 1. Sales, cash and returns cannot be changed or forged by a seller ------
as(seller, `UPDATE public.sales SET total = 1 WHERE id = '${sale}'`)
assert.equal(sql(`SELECT total::int FROM public.sales WHERE id='${sale}'`), "1500")
pass("seller cannot change a sale total")
as(seller, `UPDATE public.cash_operations SET amount = 1, amount_cash = 1 WHERE id = '${cash}'`)
assert.equal(sql(`SELECT amount::int FROM public.cash_operations WHERE id='${cash}'`), "100000")
pass("seller cannot change a cash operation")
as(seller, `UPDATE public.sale_returns SET amount = 99999 WHERE id = '${saleReturn}'`)
assert.equal(sql(`SELECT amount::int FROM public.sale_returns WHERE id='${saleReturn}'`), "1500")
pass("seller cannot change a return")
mustFail(seller, `INSERT INTO public.sales (shop_id, seller_id, total, items)
  VALUES ('${shop}', '${seller}', 10, '[]')`, /row-level security/, "seller cannot insert a sale directly")
mustFail(seller, `INSERT INTO public.cash_operations (shop_id, created_by, type, amount, reason, source, amount_cash)
  VALUES ('${shop}', '${seller}', 'income', 5000, 'x', 'cash', 5000)`, /row-level security/,
  "seller cannot insert a cash operation directly")
mustFail(seller, `INSERT INTO public.sale_returns (shop_id, sale_id, item_index, item_name, amount)
  VALUES ('${shop}', '${sale}', 0, 'x', 1500)`, /row-level security/, "seller cannot insert a return directly")

// --- 2. RPC paths keep working for sellers -----------------------------------
const cashResult = mustPass(seller, `SELECT public.create_cash_operation_atomic(
  gen_random_uuid()::text, 'outcome', 300, 'cash', 300, 0, 'Обед', true, false, NULL, NULL)`,
  "seller can still record an expense through create_cash_operation_atomic")
assert.match(cashResult, /"accepted": true/)
mustFail(seller, `SELECT public.create_cash_operation_atomic(
  gen_random_uuid()::text, 'income', 300, 'cash', 300, 0, 'Приход', true, false, NULL, NULL)`,
  /Недостаточно прав/, "seller still cannot record income through the RPC")
const saleResult = mustPass(seller, `SELECT public.commit_offline_sale(gen_random_uuid()::text, jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('product_id', '${soldProduct}', 'kind', 'product',
      'quantity', 1, 'name', 'Браслет', 'price', 3000)),
    'payment_method', 'cash', 'amount_cash', 3000, 'amount_electronic', 0, 'bonus_used', 0))`,
  "seller can still sell through commit_offline_sale")
assert.match(saleResult, /"accepted": true/, saleResult)
assert.equal(sql(`SELECT status FROM public.products WHERE id='${soldProduct}'`), "sold")

// --- 3. Product cards: seller without price rights ---------------------------
mustFail(seller, `UPDATE public.products SET purchase_price_visible = 1 WHERE id = '${product}'`,
  /Недостаточно прав.*purchase_price_visible/, "seller cannot lower the sale price (price floor base)")
mustFail(seller, `UPDATE public.products SET purchase_price = 1 WHERE id = '${product}'`,
  /Недостаточно прав.*purchase_price/, "seller cannot change the wholesale price")
mustFail(seller, `UPDATE public.products SET status = 'sold' WHERE id = '${product}'`,
  /Недостаточно прав.*status/, "seller cannot mark a product sold")
mustFail(seller, `UPDATE public.products SET deleted_at = now() WHERE id = '${product}'`,
  /Недостаточно прав.*deleted_at/, "seller cannot soft-delete a product")
mustFail(seller, `UPDATE public.products SET current_location_shop_id = current_location_shop_id,
  created_by = '${seller}' WHERE id = '${product}'`, /Недостаточно прав.*created_by/,
  "seller cannot change the product author")
mustPass(seller, `UPDATE public.products SET name = 'Кольцо с камнем', description = 'Новое', updated_at = now(),
  client_op_id = gen_random_uuid()::text WHERE id = '${product}'`, "seller can still edit card fields")
mustPass(seller, `UPDATE public.products SET purchase_price_visible = NULL, price_per_gram_purchase_visible = NULL
  WHERE id = '${zeroPriceProduct}'`, "hidden zero prices sent back as NULL are not a change")
const floorProduct = "10000000-0000-4000-8000-000000000007"
sql(`SET session_replication_role = replica;
  INSERT INTO public.products (id, shop_id, business_id, current_location_shop_id, created_by, name, weight,
    purchase_price, purchase_price_visible) VALUES
  ('${floorProduct}', '${shop}', '${business}', '${shop}', '${admin}', 'Брошь', 1, 1000, NULL)`)
mustFail(seller, `UPDATE public.products SET purchase_price_visible = 0 WHERE id = '${floorProduct}'`,
  /цену продажи/, "seller cannot turn an empty sale price into 0 (floor falls back to the wholesale price)")
mustFail(seller, `UPDATE public.products SET weight = 0, purchase_price_visible = 0
  WHERE id = '${perGramProduct}'`, /вес товара с ценой за грамм/,
  "seller cannot zero the weight (and so the price floor) of a per-gram product")
mustFail(seller, `UPDATE public.products SET weight = 3 WHERE id = '${perGramProduct}'`, /weight/,
  "seller cannot change the weight of a per-gram product")
mustPass(seller, `UPDATE public.products SET weight = 2.5 WHERE id = '${zeroPriceProduct}'`,
  "seller can still fix the weight of a fixed-price product")
mustFail(seller, `SELECT public.delete_product('${deletableProduct}')`, /только администратор/,
  "seller cannot call delete_product")
mustFail(seller, `INSERT INTO public.products (shop_id, business_id, current_location_shop_id, created_by, name,
  purchase_price, purchase_price_visible) VALUES ('${shop}', '${business}', '${shop}', '${seller}', 'Новый', 100, 200)`,
  /Добавлять товары может/, "seller without permission cannot add a priced product")
mustPass(seller, `INSERT INTO public.products (shop_id, business_id, current_location_shop_id, created_by, name,
  category, metal, weight, purchase_price, images) VALUES
  ('${shop}', '${business}', '${shop}', '${seller}', 'Лом · Золото 585', 'Лом', 'Золото 585', 2, 9600, '{}')`,
  "seller can still take scrap at the till")
mustFail(seller, `INSERT INTO public.products (shop_id, business_id, current_location_shop_id, created_by, name,
  status) VALUES ('${shop}', '${business}', '${shop}', '${seller}', 'Лом', 'sold')`,
  /только новый товар/, "seller cannot insert a product in a non-stock state")

// --- 4. Seller permissions are honoured --------------------------------------
mustPass(sellerWholesale, `UPDATE public.products SET purchase_price_visible = 1400, purchase_price = 900
  WHERE id = '${product}'`, "seller with the wholesale permission can change prices")
mustFail(sellerWholesale, `INSERT INTO public.products (shop_id, business_id, current_location_shop_id, created_by,
  name, purchase_price, purchase_price_visible) VALUES ('${shop}', '${business}', '${shop}', '${sellerWholesale}',
  'Новый', 100, 200)`, /Добавлять товары может/, "wholesale permission alone does not allow adding products")
mustPass(sellerAdd, `INSERT INTO public.products (shop_id, business_id, current_location_shop_id, created_by,
  name, purchase_price, purchase_price_visible) VALUES ('${shop}', '${business}', '${shop}', '${sellerAdd}',
  'Новый', 100, 200)`, "seller with «Добавлять товары» can add a product")

// --- 4b. Undo cannot be used to get around these rules ---------------------
const historyId = (where) => sql(`SELECT id FROM public.action_history WHERE ${where} ORDER BY seq DESC LIMIT 1`)
const undoTarget = "10000000-0000-4000-8000-000000000006"
mustPass(admin, `INSERT INTO public.products (id, shop_id, business_id, current_location_shop_id, created_by, name,
  purchase_price, purchase_price_visible) VALUES ('${undoTarget}', '${shop}', '${business}', '${shop}', '${admin}',
  'Подвеска', 700, 1000)`, "admin adds a product")
mustFail(seller, `SELECT public.undo_action('${historyId(`entity_type='product_create' AND entity_id='${undoTarget}'`)}')`,
  /только администратор/, "seller cannot hard-delete a product by undoing its creation")
assert.equal(sql(`SELECT count(*) FROM public.products WHERE id='${undoTarget}'`), "1")
mustPass(admin, `UPDATE public.products SET purchase_price_visible = 5000, purchase_price = 4000
  WHERE id = '${undoTarget}'`, "admin raises the prices")
const priceEdit = historyId(`entity_type='product' AND entity_id='${undoTarget}'`)
mustFail(seller, `SELECT public.undo_action('${priceEdit}')`, /цену продажи/,
  "seller cannot roll back an admin price change through undo")
mustFail(seller, `SELECT public.undo_edit_action('${priceEdit}')`, /permission denied/,
  "the inner undo functions are not callable by staff")
mustFail(seller, `SELECT public.undo_action_v40('${priceEdit}')`, /permission denied/,
  "undo_action_v40 is not callable by staff")
assert.equal(sql(`SELECT purchase_price_visible::int FROM public.products WHERE id='${undoTarget}'`), "5000")
mustPass(sellerWholesale, `SELECT public.undo_action('${priceEdit}')`,
  "seller with the wholesale permission may undo a price change")
mustPass(seller, `UPDATE public.products SET name = 'Подвеска-сердце' WHERE id = '${undoTarget}'`, "seller renames")
mustPass(seller, `SELECT public.undo_action('${historyId(`entity_type='product' AND entity_id='${undoTarget}'`)}')`,
  "seller can still undo a plain card edit")
mustPass(admin, `UPDATE public.products SET weight = 5 WHERE id = '${perGramProduct}'`, "admin changes a per-gram weight")
mustFail(seller, `SELECT public.undo_action('${historyId(`entity_type='product' AND entity_id='${perGramProduct}'`)}')`,
  /вес товара с ценой за грамм/, "seller cannot undo a weight change of a per-gram product")
mustPass(admin, `SELECT public.undo_action('${historyId(`entity_type='product_create' AND entity_id='${undoTarget}'`)}')`,
  "admin can undo a product creation")

// --- 5. Admin keeps direct control, and every change is logged ---------------
mustPass(admin, `UPDATE public.sales SET total = 1400 WHERE id = '${sale}'`, "admin can correct a sale")
mustPass(admin, `UPDATE public.cash_operations SET reason = 'Размен утром' WHERE id = '${cash}'`,
  "admin can correct a cash operation")
mustPass(admin, `SELECT public.delete_product('${deletableProduct}')`, "admin can delete a product")

const log = JSON.parse(sql(`SELECT coalesce(json_agg(l ORDER BY id), '[]') FROM public.security_audit_log l`))
const find = (predicate, label) => {
  const row = log.find(predicate)
  assert.ok(row, `${label}: not in ${JSON.stringify(log, null, 1)}`)
  pass(label)
  return row
}
const saleEdit = find((r) => r.table_name === "sales" && r.via === "direct" && r.changed_fields.includes("total"),
  "admin sale edit is in the security log")
assert.equal(Number(saleEdit.old_values.total), 1500)
assert.equal(Number(saleEdit.new_values.total), 1400)
assert.equal(saleEdit.actor_id, admin)
assert.equal(saleEdit.actor_name, "Админ")
assert.match(saleEdit.subject, /^Чек \d\d\.\d\d\.\d{4} \d\d:\d\d · 1500 с$/)
pass("log entries name what was changed")
find((r) => r.table_name === "cash_operations" && r.changed_fields.includes("reason"),
  "admin cash edit is in the security log")
find((r) => r.table_name === "products" && r.via === "direct" && r.actor_id === sellerWholesale
  && r.changed_fields.includes("purchase_price_visible") && r.subject === "Кольцо с камнем",
  "seller price change is in the security log, with the product name")
find((r) => r.table_name === "products" && r.row_id === deletableProduct && r.via === "rpc",
  "product deletion is in the security log")
assert.ok(!log.some((r) => r.row_id === soldProduct),
  "a normal sale must not log the product status change")
pass("a normal sale does not add product noise to the log")
assert.ok(!log.some((r) => r.table_name === "products" && r.row_id === product
  && r.actor_id === seller), "card-only edits stay out of the security log")
pass("card-only edits stay in action_history, not in the security log")

// --- 6. The log itself is admin-only and append-only ------------------------
assert.equal(as(seller, "SELECT count(*) FROM public.security_audit_log").out, "0")
pass("seller cannot read the security log")
assert.ok(Number(as(admin, "SELECT count(*) FROM public.security_audit_log").out) >= 4)
pass("admin can read the security log")
mustFail(admin, "DELETE FROM public.security_audit_log", /permission denied/, "admin cannot delete log entries")
mustFail(admin, "UPDATE public.security_audit_log SET actor_name = 'x'", /permission denied/,
  "admin cannot rewrite log entries")
mustFail(seller, `INSERT INTO public.security_audit_log (shop_id, table_name, operation, via)
  VALUES ('${shop}', 'sales', 'UPDATE', 'direct')`, /permission denied/, "nobody can forge log entries")
mustFail(seller, "SELECT public.delete_product_unchecked(gen_random_uuid())", /permission denied/,
  "the unchecked delete function is not callable by staff")

console.log("All staff lockdown checks passed")
