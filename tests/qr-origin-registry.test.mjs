import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  canAcceptReceivedQrFromCache,
  hasExactCurrentShopQrProduct,
  hasReceivedQrIdentity,
  mergeReceivedQrIdentities,
  normalizeReceivedQrRegistry,
} from "../lib/qr-origin-registry-core.ts"

const product = (overrides = {}) => ({
  id: "received-product",
  shop_id: "source-shop",
  current_location_shop_id: "destination-shop",
  shop_seq_id: 12,
  qr_origin_shop_seq_id: 12,
  qr_accepted_at_shop_id: "destination-shop",
  sku: "RY00042",
  status: "in_stock",
  deleted_at: null,
  ...overrides,
})

test("received QR registry adds new source branches dynamically without duplicate SKUs", () => {
  const first = mergeReceivedQrIdentities({}, [
    { shopSeqId: 12, sku: "ry00042" },
    { shopSeqId: 12, sku: "RY00042" },
  ])
  const next = mergeReceivedQrIdentities(first, [
    { shopSeqId: 18, sku: "BR00003" },
    { shopSeqId: 0, sku: "XX00001" },
    { shopSeqId: 20, sku: "invalid" },
  ])

  assert.deepEqual(next, { "12": ["RY00042"], "18": ["BR00003"] })
  assert.equal(hasReceivedQrIdentity(next, 12, "ry00042"), true)
  assert.equal(hasReceivedQrIdentity(next, 12, "BR00003"), false)
  assert.equal(hasReceivedQrIdentity(next, 18, "BR00003"), true)
})

test("cached receipt validation requires origin, exact SKU, and active local stock", () => {
  const registry = { "12": ["RY00042"] }
  assert.equal(canAcceptReceivedQrFromCache(registry, [product()], "destination-shop", 12, "ry00042"), true)
  assert.equal(canAcceptReceivedQrFromCache(registry, [product()], "destination-shop", 13, "RY00042"), false)
  assert.equal(canAcceptReceivedQrFromCache(registry, [product()], "destination-shop", 12, "BR00003"), false)
  assert.equal(canAcceptReceivedQrFromCache(registry, [product()], "another-shop", 12, "RY00042"), false)
  assert.equal(canAcceptReceivedQrFromCache(
    registry,
    [product({ status: "sold" })],
    "destination-shop",
    12,
    "RY00042",
  ), false)
  assert.equal(canAcceptReceivedQrFromCache(
    registry,
    [product({ deleted_at: "2026-12-04T00:00:00Z" })],
    "destination-shop",
    12,
    "RY00042",
  ), false)
})

test("cache can validate one received SKU without virtual origin metadata", () => {
  const registry = { "12": ["RY00042"] }
  assert.equal(canAcceptReceivedQrFromCache(
    registry,
    [product({ shop_seq_id: null, qr_origin_shop_seq_id: null })],
    "destination-shop",
    12,
    "RY00042",
  ), true)
})

test("cache refuses ambiguous received SKUs without origin metadata", () => {
  const registry = { "12": ["RY00042"] }
  assert.equal(canAcceptReceivedQrFromCache(
    registry,
    [
      product({ id: "first", shop_seq_id: null, qr_origin_shop_seq_id: null }),
      product({ id: "second", shop_seq_id: null, qr_origin_shop_seq_id: null }),
    ],
    "destination-shop",
    12,
    "RY00042",
  ), false)
})

test("an exact active local QR product is accepted without a transfer receipt", () => {
  assert.equal(hasExactCurrentShopQrProduct([product()], "destination-shop", 12, "ry00042"), true)
  assert.equal(hasExactCurrentShopQrProduct(
    [product({ shop_seq_id: null })],
    "destination-shop",
    12,
    "RY00042",
  ), true)
  assert.equal(hasExactCurrentShopQrProduct(
    [product({ shop_seq_id: null, qr_origin_shop_seq_id: null })],
    "destination-shop",
    12,
    "RY00042",
  ), false)
  assert.equal(hasExactCurrentShopQrProduct(
    [product({ qr_accepted_at_shop_id: "another-shop" })],
    "destination-shop",
    12,
    "RY00042",
  ), false)
  assert.equal(hasExactCurrentShopQrProduct([product()], "destination-shop", 18, "RY00042"), false)
  assert.equal(hasExactCurrentShopQrProduct(
    [product({ shop_id: "destination-shop", shop_seq_id: null, qr_origin_shop_seq_id: null })],
    "destination-shop",
    12,
    "RY00042",
  ), false)
  assert.equal(hasExactCurrentShopQrProduct(
    [
      product({ id: "first", shop_seq_id: null }),
      product({ id: "second", shop_seq_id: null }),
    ],
    "destination-shop",
    12,
    "RY00042",
  ), false)
  assert.equal(hasExactCurrentShopQrProduct(
    [product({ status: "sold" })],
    "destination-shop",
    12,
    "RY00042",
  ), false)
  assert.equal(hasExactCurrentShopQrProduct([product()], "another-shop", 12, "RY00042"), false)
})

test("malformed local registry entries are discarded", () => {
  assert.deepEqual(normalizeReceivedQrRegistry({
    "12": ["RY00042", "bad/sku"],
    "not-a-shop": ["BR00001"],
    "0": ["XX00001"],
  }), { "12": ["RY00042"] })
})

test("QR validation checks local stock first and online checks run beside local lookup", () => {
  const source = readFileSync(new URL("../lib/qr-origin-registry.ts", import.meta.url), "utf8")
  const coreSource = readFileSync(new URL("../lib/qr-origin-registry-core.ts", import.meta.url), "utf8")
  const productAction = readFileSync(new URL("../app/actions/products.ts", import.meta.url), "utf8")
  const localDatabase = readFileSync(new URL("../lib/local-db/db.ts", import.meta.url), "utf8")
  assert.match(localDatabase, /const DB_VERSION = 6/)
  assert.match(localDatabase, /indexNames\.contains\('sku'\)[\s\S]*?createIndex\('sku', 'sku'\)/)
  assert.match(
    source,
    /const serverCheckPromise[\s\S]*?checkQrShop\(shopSeqId, sku\)\.catch\(\(\) => null\)[\s\S]*?const localProductsPromise = getLocalProductsBySku\(sku\)[\s\S]*?canUseReceivedQrCache\(shopId, shopSeqId, sku, products\)[\s\S]*?Promise\.all\(\[localProductsPromise, cacheCheckPromise\]\)/,
  )
  assert.match(source, /hasExactCurrentShopQrProduct\(localProducts, shopId, shopSeqId, sku\)[\s\S]*?return \{ ok: true/)
  assert.match(source, /getSavedUserSession/)
  assert.match(source, /session\?\.profile\?\.shop_id/)
  assert.match(source, /ownSettings\.seq_id !== shopSeqId[\s\S]*?reason: "foreign_shop"[\s\S]*?scannedSeqId: shopSeqId[\s\S]*?ownSeqId/)
  assert.match(source, /serverCheck\?\.reason === "foreign_shop" \|\| serverCheck\?\.reason === "unauthorized"/)
  assert.match(source, /if \(cachedMatch\) return \{ ok: true, shopSeqId, shopName: null \}/)
  assert.match(productAction, /"qr_origin_shop_seq_id"[\s\S]*?"qr_accepted_at_shop_id"/)
  assert.match(productAction, /shop_seq_id: p\.qr_origin_shop_seq_id \?\? seqByShop\.get\(p\.shop_id\)/)
  assert.match(
    coreSource,
    /qr_origin_shop_seq_id \?\? product\.shop_seq_id[\s\S]*?product\.qr_accepted_at_shop_id === shopId/,
  )
})
