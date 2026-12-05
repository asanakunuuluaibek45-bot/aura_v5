import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

// Behaviour is covered against a real database by
// scripts/test-staff-lockdown-postgres.mjs (npm run test:lockdown:postgres).
// These checks keep the SQL in step with the app code without PostgreSQL.
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
const migration = read("supabase/migrations/036_staff_write_lockdown.sql")
const schema = read("supabase/schema.sql")

function sqlArray(name) {
  const match = migration.match(new RegExp(`${name} constant text\\[\\] := ARRAY\\[([^\\]]*)\\]`))
  assert.ok(match, `missing ${name} in migration 036`)
  return [...match[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort()
}

test("the product guard allows exactly the fields the app edits", () => {
  const editFields = read("lib/local-db/product-record.ts")
    .match(/PRODUCT_EDIT_FIELDS = \[([\s\S]*?)\] as const/)[1]
  const appFields = [...editFields.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
  const priceFields = sqlArray("v_price_fields")
  const cardFields = sqlArray("v_card_fields")

  assert.deepEqual(priceFields, [
    "price_per_gram_purchase", "price_per_gram_purchase_visible",
    "purchase_price", "purchase_price_visible",
  ])
  // A field added to the product form must be added to the guard too, or
  // sellers' offline edits will start failing in the database.
  assert.deepEqual(
    [...cardFields, ...priceFields].filter((f) => !["updated_at", "client_op_id"].includes(f)).sort(),
    [...appFields].sort(),
  )
})

test("staff write policies on sales, returns and cash are dropped, not recreated", () => {
  for (const policy of [
    "sales: shop update", "sales: insert own",
    "sale_returns: shop update", "sale_returns: shop insert",
    "cash_operations: shop update", "cash_operations: insert own",
  ]) {
    assert.match(migration, new RegExp(`DROP POLICY IF EXISTS "${policy}"`))
    assert.doesNotMatch(migration, new RegExp(`CREATE POLICY "${policy}"`))
  }
  for (const table of ["sales", "sale_returns", "cash_operations"]) {
    assert.match(
      migration,
      new RegExp(`CREATE POLICY "${table}: admin update"[\\s\\S]*?USING \\(public\\.is_shop_admin\\(\\)`),
    )
  }
})

test("RPCs that staff still rely on run with owner rights", () => {
  assert.match(migration, /ALTER FUNCTION public\.commit_offline_sale\(text, jsonb\) SECURITY DEFINER;/)
  assert.match(migration, /ALTER FUNCTION public\.create_cash_operation_atomic\([\s\S]*?\) SECURITY DEFINER;/)
})

test("schema.sql loads in order and includes migration 036", () => {
  assert.ok(
    schema.indexOf("CREATE TABLE public.profiles (") < schema.indexOf("CREATE FUNCTION public.set_seller_permissions("),
    "set_seller_permissions returns public.profiles, so the table must come first",
  )
  assert.match(schema, /^\\ir migrations\/036_staff_write_lockdown\.sql$/m)
})

test("migration 034 ends with a single COMMIT", () => {
  const tail = read("supabase/migrations/034_seller_price_floor.sql").trimEnd()
  assert.match(tail, /END;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';\nCOMMIT;$/)
  assert.equal(tail.match(/^COMMIT;$/gm).length, 1)
})
