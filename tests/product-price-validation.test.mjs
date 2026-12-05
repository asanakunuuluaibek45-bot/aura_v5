import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import vm from "node:vm"

const validationSource = readFileSync(
  new URL("../lib/product-price-validation.ts", import.meta.url),
  "utf8",
).replace(/^export\s+/gm, "")
const context = vm.createContext({})
vm.runInContext(
  `${stripTypeScriptTypes(validationSource, { mode: "strip" })}\nglobalThis.validateProductPrices = validateProductPrices`,
  context,
)
const validate = (prices, requirePrices = true) =>
  JSON.parse(JSON.stringify(context.validateProductPrices(prices, requirePrices)))

const dialogSource = readFileSync(
  new URL("../components/crm/screens/sklad/add-edit-Product/product-dialog.tsx", import.meta.url),
  "utf8",
)

test("wholesale and sale prices are required when they are shown", () => {
  assert.deepEqual(Object.keys(validate({ purchase_price: 0, purchase_price_visible: 0 })).sort(), [
    "purchase_price",
    "purchase_price_visible",
  ])
  assert.deepEqual(Object.keys(validate({ purchase_price: 1000, purchase_price_visible: 0 })), [
    "purchase_price_visible",
  ])
  assert.deepEqual(Object.keys(validate({ purchase_price: 0, purchase_price_visible: 1500 })), [
    "purchase_price",
  ])
  assert.deepEqual(Object.keys(validate({ purchase_price: -5, purchase_price_visible: Number.NaN })).sort(), [
    "purchase_price",
    "purchase_price_visible",
  ])
})

test("filled prices pass and the label price stays optional", () => {
  assert.deepEqual(validate({ purchase_price: 1000, purchase_price_visible: 1500, sale_price: 0 }), {})
})

test("sellers, who cannot see the price fields, are not blocked", () => {
  assert.deepEqual(validate({ purchase_price: 0, purchase_price_visible: 0 }, false), {})
})

test("product dialog blocks save on missing prices and uses the agreed labels", () => {
  assert.match(dialogSource, /validateProductPrices\(form, canSeePurchasePrice\)/)
  assert.match(
    dialogSource,
    /if \(priceErrors\.purchase_price \|\| priceErrors\.purchase_price_visible\) \{[\s\S]*?return\s*\}[\s\S]*?setSaving\(true\)/,
  )
  assert.match(dialogSource, /<div className="text-sm font-medium">Цена продажи<\/div>/)
  assert.match(dialogSource, /Продавец видит эту цену при продаже\. Оптовая \(закупочная\) цена доступна только администратору\./)
  assert.doesNotMatch(dialogSource, /Закупочная цена, видимая продавцу/)
})
