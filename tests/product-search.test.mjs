import assert from "node:assert/strict"
import test from "node:test"
import { filterProductsByQrIdentity } from "../lib/product-search.ts"

const products = [
  { id: "local", sku: "AU00042", shop_seq_id: 5 },
  { id: "transferred", sku: "AU00042", shop_seq_id: 39 },
  { id: "other-article", sku: "AU00043", shop_seq_id: 39 },
]

test("a scanned QR selects the matching SKU from its original branch", () => {
  assert.deepEqual(
    filterProductsByQrIdentity(products, { sku: "au00042", shopSeqId: 39 }).map((product) => product.id),
    ["transferred"],
  )
})

test("manual searches keep branch-local duplicate SKUs visible for selection", () => {
  assert.deepEqual(
    filterProductsByQrIdentity(products.filter((product) => product.sku === "AU00042"), null)
      .map((product) => product.id),
    ["local", "transferred"],
  )
})
