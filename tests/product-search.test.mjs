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

test("a scanned QR can find one unique product when cached origin metadata is missing", () => {
  const syncedProducts = [
    { id: "received", sku: "RY00042", shop_seq_id: null },
    { id: "other", sku: "RY00043", shop_seq_id: null },
  ]

  assert.deepEqual(
    filterProductsByQrIdentity(syncedProducts, { sku: "ry00042", shopSeqId: 12 }).map((product) => product.id),
    ["received"],
  )
})

test("a scanned QR does not guess when duplicate SKUs lack origin metadata", () => {
  const syncedProducts = [
    { id: "first", sku: "RY00042", shop_seq_id: null },
    { id: "second", sku: "RY00042", shop_seq_id: null },
  ]

  assert.deepEqual(filterProductsByQrIdentity(syncedProducts, { sku: "RY00042", shopSeqId: 12 }), [])
})

test("manual searches keep branch-local duplicate SKUs visible for selection", () => {
  assert.deepEqual(
    filterProductsByQrIdentity(products.filter((product) => product.sku === "AU00042"), null)
      .map((product) => product.id),
    ["local", "transferred"],
  )
})
