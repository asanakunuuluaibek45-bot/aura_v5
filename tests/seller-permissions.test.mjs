import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import vm from "node:vm"

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

const permissionsSource = read("lib/seller-permissions.ts").replace(/^export\s+/gm, "")
const context = vm.createContext({})
vm.runInContext(
  `${stripTypeScriptTypes(permissionsSource, { mode: "strip" })}
globalThis.canManageWholesalePrice = canManageWholesalePrice
globalThis.canAddProducts = canAddProducts`,
  context,
)
const { canManageWholesalePrice, canAddProducts } = context

test("admins always have both permissions", () => {
  for (const role of ["admin", "super_admin"]) {
    assert.equal(canManageWholesalePrice({ role }), true)
    assert.equal(canAddProducts({ role }), true)
  }
})

test("sellers have no permissions until the admin enables them", () => {
  assert.equal(canManageWholesalePrice({ role: "seller" }), false)
  assert.equal(canAddProducts({ role: "seller" }), false)
  assert.equal(canManageWholesalePrice({ role: "seller", can_manage_wholesale_price: true }), true)
  assert.equal(canAddProducts({ role: "seller", can_manage_wholesale_price: true }), false)
  assert.equal(canAddProducts(null), false)
})

test("adding products implies access to the wholesale price", () => {
  const seller = { role: "seller", can_add_products: true, can_manage_wholesale_price: false }
  assert.equal(canAddProducts(seller), true)
  assert.equal(canManageWholesalePrice(seller), true)
})

test("migration adds the permissions and stops sellers from granting them to themselves", () => {
  const migration = read("supabase/migrations/035_seller_permissions.sql")
  assert.match(migration, /ADD COLUMN IF NOT EXISTS can_manage_wholesale_price boolean NOT NULL DEFAULT false/)
  assert.match(migration, /ADD COLUMN IF NOT EXISTS can_add_products boolean NOT NULL DEFAULT false/)
  assert.match(migration, /new\.can_manage_wholesale_price := old\.can_manage_wholesale_price;/)
  assert.match(migration, /new\.can_add_products\s+:= old\.can_add_products;/)
  assert.match(migration, /if not public\.is_shop_admin\(\) then/)
  assert.match(migration, /and role = 'seller'/)
  const schema = read("supabase/schema.sql")
  assert.match(schema, /CREATE FUNCTION public\.set_seller_permissions\(/)
  assert.match(schema, /can_add_products boolean DEFAULT false NOT NULL/)
})

test("server actions enforce the permissions", () => {
  const products = read("app/actions/products.ts")
  assert.match(products, /export async function createProduct\(input: ProductInput\)[\s\S]*?if \(!canAddProducts\(context\.profile\)\)/)
  // Scrap intake builds the product itself from a narrow set of fields.
  const scrap = products.slice(products.indexOf("export async function createScrapIntakeProduct"))
  assert.match(scrap, /purchase_price_visible: null,/)
  assert.match(scrap, /images: \[\],/)
  assert.doesNotMatch(scrap.slice(0, scrap.indexOf("async function insertProduct")), /\.\.\.input/)
  assert.match(products, /validateProductPrices\(input, true\)/)
  assert.match(products, /if \(!canManageWholesalePrice\(profile\)\) \{\s*delete patch\.purchase_price\s*delete patch\.price_per_gram_purchase/)
  assert.match(read("app/actions/article.ts"), /if \(!canAddProducts\(profile\)\)/)
  // Scrap intake in the till stays available to every seller.
  assert.match(read("components/crm/screens/kassa/kassa-scrap.tsx"), /createScrapIntakeProduct\(productPayload\)/)
  const contract = read("lib/native-action-contract.mjs")
  assert.match(contract, /"setSellerPermissions"/)
  assert.match(contract, /"createScrapIntakeProduct"/)
})

test("the dashboard and cabinet use the permissions", () => {
  const dashboard = read("components/crm/dashboard.tsx")
  assert.match(dashboard, /canEditWholesalePrice=\{canEditWholesalePrice\}/)
  assert.match(dashboard, /showAdd=\{canCreateProducts\}/)
  const sklad = read("components/crm/screens/sklad/index.tsx")
  assert.match(sklad, /canSeePurchasePrice=\{canEditWholesalePrice \?\? canSeePurchasePrice\}/)
  const cabinet = read("components/crm/screens/kabinet/index.tsx")
  assert.match(cabinet, /canEditPermissions=\{m\.role === "seller"\}/)
  assert.match(cabinet, /setSellerPermissions\(id, permissions\)/)
})
