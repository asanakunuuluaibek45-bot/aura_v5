import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import { calculateSellerMinimumPrice } from "../lib/price-floor.ts"

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
const migration = read("supabase/migrations/034_seller_price_floor.sql")
const checkout = read("components/crm/screens/kassa/index.tsx")
const cart = read("components/crm/screens/kassa/kassa-cart.tsx")
const localCrm = read("lib/local-db/use-local-crm.ts")
const cabinetAction = read("app/actions/cabinet.ts")

test("minimum price uses visible purchase price, falls back to real cost, and rounds up", () => {
  assert.equal(calculateSellerMinimumPrice(1000.01, 1500, 0), 1001)
  assert.equal(calculateSellerMinimumPrice(1000, 1500, 12.5), 875)
  assert.equal(calculateSellerMinimumPrice(null, 1500, 10), 1350)
  assert.equal(calculateSellerMinimumPrice(undefined, 1500.01, 100), 0)
  assert.equal(calculateSellerMinimumPrice(1000, 1500, 150), 0)
})

test("seller cart clamps price and discount, shows the floor, and blocks checkout violations", () => {
  assert.match(checkout, /minimumPriceForItem/)
  assert.match(checkout, /Math\.max\(minimumPrice, round\(toNumber\(value\)\)\)/)
  assert.match(checkout, /Math\.max\(0, i\.price - minimumPrice\)/)
  assert.match(checkout, /if \(hasPriceBelowMinimum\)/)
  assert.match(cart, /Минимальная цена: \{formatSom\(minimumPrice\)\}/)
  assert.match(cart, /hasPriceBelowMinimum\}/)
  assert.match(cart, /max=\{isAdmin \|\| item\.kind === "scrap" \? item\.price : Math\.max/)
})

test("the setting is admin-only, bounded in storage, and cached for offline checkout", () => {
  assert.match(cabinetAction, /profile\.role !== "admin"/)
  assert.match(cabinetAction, /percent < 0 \|\| percent > 100/)
  assert.match(migration, /seller_discount_below_visible_percent numeric\(5,2\) NOT NULL DEFAULT 0/)
  assert.match(migration, /CHECK \(seller_discount_below_visible_percent BETWEEN 0 AND 100\)/)
  assert.match(localCrm, /getShopRecords<Pick<ShopSettings,[\s\S]*?'shop_settings'/)
})

test("RPC records discounts and price violations without rejecting a below-floor sale", () => {
  assert.match(migration, /v_discount_total := v_discount_total \+ \(v_original_price - v_price\)/)
  assert.match(migration, /v_total := greatest\(0, v_subtotal - v_discount_total - v_bonus_used\)/)
  assert.match(migration, /v_declaration_block := substring\(/)
  assert.match(migration, /v_price_below_min_flag\[\[:space:\]\]\+boolean/)
  assert.match(migration, /client_op_id, credit_balance/)
  assert.match(migration, /client_op_id\\n'\s*\|\| E'  \) VALUES \('/)
  assert.match(migration, /price_below_min_flag\\n'\s*\|\| E'  \) VALUES \('/)
  assert.match(migration, /v_price_below_min_flag\\n'\s*\|\| E'  \);/)
  assert.match(migration, /v_price_below_min_flag := true/)
  assert.match(migration, /INSERT INTO public\.store_notifications/)
  assert.match(migration, /admin_profile\.role::text = ''admin''/)
  assert.doesNotMatch(migration, /IF v_price < v_min_price THEN\s+RAISE EXCEPTION/)
})

test("checkout saves original price, item discount, and history displays below-floor receipts", () => {
  assert.match(checkout, /original_price: item\.price/)
  assert.match(checkout, /line_discount: item\.price - salePrice/)
  assert.match(read("components/crm/sales-history/sale-unit-card.tsx"), /Ниже минимальной цены/)
  assert.match(localCrm, /const discount = Math\.max\(0, Math\.min\(Number\(input\.discount\)/)
  assert.match(read("app/actions/sales.ts"), /cash_operation_id, price_below_min_flag/)
})
