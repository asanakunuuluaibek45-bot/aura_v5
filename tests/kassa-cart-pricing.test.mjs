import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import { calculateGramFromTotal, calculateTotalFromGram } from "../lib/price-calculation.ts"

const cartSource = readFileSync(new URL("../components/crm/screens/kassa/kassa-cart.tsx", import.meta.url), "utf8")
const checkoutSource = readFileSync(new URL("../components/crm/screens/kassa/index.tsx", import.meta.url), "utf8")

test("editing total price updates price per gram and vice versa", () => {
  assert.equal(calculateGramFromTotal(2, 17000), 8500)
  assert.equal(calculateTotalFromGram(2, 8500), 17000)
  assert.equal(calculateGramFromTotal(3, 101), 33.67)
  assert.equal(calculateTotalFromGram(3, 33.67), 101)
})

test("the cart uses one scroll area and keeps discounts under Additional", () => {
  assert.doesNotMatch(cartSource, /Своя цена|<Tag/)
  assert.doesNotMatch(cartSource, /max-h-\[34vh\]\s+overflow-y-auto/)
  assert.match(cartSource, /Цена изделия \$\{i\.name\}/)
  assert.match(checkoutSource, /changeItemPrice=\{changeItemPrice\}/)
  assert.match(cartSource, /border-primary\/20 bg-primary\/5/)
  assert.match(cartSource, /Скидка/)
  assert.match(cartSource, /h-11 w-11[^"]*border-destructive/)
})

test("the checkout updates the unit price from the entered total", () => {
  assert.match(checkoutSource, /calculateGramFromTotal\(i\.weight, price\)/)
  assert.match(checkoutSource, /calculateTotalFromGram\(i\.weight, perGram\)/)
})
