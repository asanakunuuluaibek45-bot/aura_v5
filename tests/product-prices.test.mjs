import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import vm from "node:vm"

const pricesSource = readFileSync(
  new URL("../lib/product-prices.ts", import.meta.url),
  "utf8",
).replace(/^export\s+/gm, "")
const context = vm.createContext({})
vm.runInContext(
  `${stripTypeScriptTypes(pricesSource, { mode: "strip" })}
globalThis.validateProductPrices = validateProductPrices
globalThis.labelPriceFromSale = labelPriceFromSale`,
  context,
)
const validate = (prices, requirePrices = true, original = null) =>
  JSON.parse(JSON.stringify(context.validateProductPrices(prices, requirePrices, original)))

const dialogSource = readFileSync(
  new URL("../components/crm/screens/sklad/add-edit-Product/product-dialog.tsx", import.meta.url),
  "utf8",
)
const hookSource = readFileSync(new URL("../hooks/useProductForm.ts", import.meta.url), "utf8")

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

test("existing products created before the rule are not blocked by an empty price", () => {
  const legacy = { purchase_price: 0, purchase_price_visible: null }
  assert.deepEqual(validate({ purchase_price: 0, purchase_price_visible: 0 }, true, legacy), {})
  // A price that was already filled cannot be cleared.
  const filled = { purchase_price: 1000, purchase_price_visible: 1500 }
  assert.deepEqual(Object.keys(validate({ purchase_price: 0, purchase_price_visible: 0 }, true, filled)).sort(), [
    "purchase_price",
    "purchase_price_visible",
  ])
})

test("label price follows the sale price with a multiplier", () => {
  assert.equal(context.labelPriceFromSale(15000, 1), 15000)
  assert.equal(context.labelPriceFromSale(15000, 2), 30000)
  assert.equal(context.labelPriceFromSale(15000, 1.5), 22500)
  assert.equal(context.labelPriceFromSale(12345, 1.2), 14814)
  assert.equal(context.labelPriceFromSale(0, 2), 0)
})

test("product form links the label to the sale price until it is typed manually", () => {
  assert.match(hookSource, /const changePurchasePriceVisible = [\s\S]*?withLinkedLabel\(/)
  assert.match(hookSource, /const changeSalePrice = [\s\S]*?setLabelMultiplier\(null\)/)
  assert.match(hookSource, /const changeGramSale = [\s\S]*?setLabelMultiplier\(null\)/)
  assert.match(dialogSource, /LABEL_PRICE_MULTIPLIERS\.map/)
  assert.match(dialogSource, /linkLabelPrice\(1 \+ percent \/ 100\)/)
})

test("product dialog blocks save on missing prices and uses the agreed labels", () => {
  assert.match(dialogSource, /validateProductPrices\(form, canSeePurchasePrice, product\)/)
  assert.match(
    dialogSource,
    /if \(priceErrors\.purchase_price \|\| priceErrors\.purchase_price_visible\) \{[\s\S]*?return\s*\}[\s\S]*?setSaving\(true\)/,
  )
  assert.match(dialogSource, /<div className="text-sm font-medium">Цена продажи<\/div>/)
  assert.match(dialogSource, /Продавец видит эту цену при продаже\. Оптовая \(закупочная\) цена доступна только администратору\./)
  assert.doesNotMatch(dialogSource, /Закупочная цена, видимая продавцу/)
})
