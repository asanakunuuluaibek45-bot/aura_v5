import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import { calculateGramFromTotal, calculateTotalFromGram } from "../lib/price-calculation.ts"

const cartSource = readFileSync(new URL("../components/crm/screens/kassa/kassa-cart.tsx", import.meta.url), "utf8")
const checkoutSource = readFileSync(new URL("../components/crm/screens/kassa/index.tsx", import.meta.url), "utf8")
const searchSource = readFileSync(new URL("../components/crm/screens/kassa/kassa-search.tsx", import.meta.url), "utf8")
const productSearchSource = readFileSync(new URL("../components/crm/product-search.tsx", import.meta.url), "utf8")

test("editing total price updates price per gram and vice versa", () => {
  assert.equal(calculateGramFromTotal(2, 17000), 8500)
  assert.equal(calculateGramFromTotal(2, 16000), 8000)
  assert.equal(calculateTotalFromGram(2, 8500), 17000)
  assert.equal(calculateGramFromTotal(3, 101), 33.67)
  assert.equal(calculateTotalFromGram(3, 33.67), 101)
})

test("the cart uses one scroll area and keeps discounts under Additional", () => {
  assert.doesNotMatch(cartSource, /Своя цена|<Tag/)
  assert.doesNotMatch(cartSource, /max-h-\[34vh\]\s+overflow-y-auto/)
  assert.match(cartSource, /Цена продажи \$\{i\.name\}/)
  assert.match(checkoutSource, /changeItemPrice=\{changeItemPrice\}/)
  assert.match(cartSource, /border-primary\/20 bg-primary\/5/)
  assert.match(cartSource, /Скидка/)
  assert.match(cartSource, /h-11 w-11[^"]*border-destructive/)
})

test("the checkout updates the unit price from the entered total", () => {
  assert.match(checkoutSource, /calculateGramFromTotal\(i\.weight, price\)/)
  assert.match(checkoutSource, /calculateTotalFromGram\(i\.weight, enteredPerGram\)/)
  assert.match(
    checkoutSource,
    /const initialSalePrice = viewRole === "seller"[\s\S]*?Math\.max\(minimumPrice, p\.purchase_price_visible \?\? p\.sale_price\)/,
  )
  assert.match(
    checkoutSource,
    /price_per_gram:\s*p\.weight > 0\s*\?\s*calculateGramFromTotal\(p\.weight, initialSalePrice\)\s*:\s*p\.price_per_gram_purchase_visible \?\? p\.price_per_gram_sale/,
  )
  assert.match(checkoutSource, /price: initialSalePrice/)
})

test("cart shows one editable sale price and a highlighted remove button", () => {
  assert.match(cartSource, /Цена продажи:/)
  assert.doesNotMatch(cartSource, /product\?\.purchase_price_visible/)
  assert.match(cartSource, /className="h-9 w-9 shrink-0 self-start rounded-lg text-destructive/)
  assert.match(cartSource, /<Trash2 className="h-5 w-5" \/>/)
})

test("search cards stay visible, toggle from anywhere, and highlight when selected", () => {
  assert.match(checkoutSource, /const selectedProducts = products\.filter\(\(product\) => cartProductIds\.has\(product\.id\)\)/)
  assert.match(checkoutSource, /matchingProducts\.filter\(\(product\) => !cartProductIds\.has\(product\.id\)\)/)
  assert.match(searchSource, /role="button"[\s\S]*?aria-pressed=\{isInCart\}/)
  assert.match(searchSource, /onClick=\{\(\) => onToggleCart\(p\)\}/)
  assert.match(searchSource, /border-primary\/20 bg-primary\/5/)
  assert.match(searchSource, /const hasSelectedResults = visibleResults\.some/)
  assert.match(searchSource, /const shouldShowResults = isSearching \|\| hasSelectedResults/)
  assert.match(searchSource, /flex h-7 shrink-0 items-center rounded-lg border/)
})

test("QR scan allows adding immediately but prevents checkout until verified", () => {
  assert.match(
    productSearchSource,
    /onChange\(parsed\.sku\)[\s\S]*?onScan\?\.\(parsed\.sku, parsed\.shopSeqId, "pending"\)[\s\S]*?validateQrIdentity/,
  )
  assert.match(productSearchSource, /if \(!check\.ok\) \{[\s\S]*?onChange\(""\)[\s\S]*?onScan\?\.\(parsed\.sku, parsed\.shopSeqId, "rejected"\)/)
  assert.match(productSearchSource, /if \(!isCurrentAttempt\(\)\) return/)
  assert.match(productSearchSource, /onScan\?\.\(parsed\.sku, parsed\.shopSeqId, "failed"\)/)
  assert.match(checkoutSource, /onImmediateSearch=\{\(sku\) => setDebounced\(sku\)\}/)
  assert.match(searchSource, /onImmediateSearch\(sku\)/)
  assert.match(searchSource, /scanPending && scannedQrIdentity[\s\S]*?product\.sku\?\.trim\(\)\.toLocaleUpperCase/)
  assert.match(searchSource, /onClick=\{\(\) => onToggleCart\(p\)\}/)
  assert.match(checkoutSource, /if \(qrValidationPending\)[\s\S]*?Нельзя завершить продажу/)
  assert.match(checkoutSource, /if \(qrValidationPending\)[\s\S]*?Дождитесь проверки магазина/)
  assert.match(cartSource, /disabled=\{cart\.length === 0 \|\| submitting \|\| qrValidationPending \|\| hasPriceBelowMinimum\}/)
  assert.match(cartSource, /Товар можно добавить в чек, но продажа станет доступна после проверки QR-кода/)
  assert.match(searchSource, /Товар найден по артикулу, проверяем ID магазина…/)
  assert.match(searchSource, /Не удалось проверить ID магазина\. Пересканируйте QR\./)
})
