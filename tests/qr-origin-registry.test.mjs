import assert from "node:assert/strict"
import test from "node:test"
import {
  canAcceptReceivedQrOffline,
  hasReceivedQrIdentity,
  mergeReceivedQrIdentities,
  normalizeReceivedQrRegistry,
} from "../lib/qr-origin-registry-core.ts"

const product = (overrides = {}) => ({
  id: "received-product",
  shop_id: "source-shop",
  current_location_shop_id: "destination-shop",
  shop_seq_id: 12,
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

test("offline receipt validation requires origin, exact SKU, and active local stock", () => {
  const registry = { "12": ["RY00042"] }
  assert.equal(canAcceptReceivedQrOffline(registry, [product()], "destination-shop", 12, "ry00042"), true)
  assert.equal(canAcceptReceivedQrOffline(registry, [product()], "destination-shop", 13, "RY00042"), false)
  assert.equal(canAcceptReceivedQrOffline(registry, [product()], "destination-shop", 12, "BR00003"), false)
  assert.equal(canAcceptReceivedQrOffline(registry, [product()], "another-shop", 12, "RY00042"), false)
  assert.equal(canAcceptReceivedQrOffline(
    registry,
    [product({ status: "sold" })],
    "destination-shop",
    12,
    "RY00042",
  ), false)
  assert.equal(canAcceptReceivedQrOffline(
    registry,
    [product({ deleted_at: "2026-12-04T00:00:00Z" })],
    "destination-shop",
    12,
    "RY00042",
  ), false)
})

test("malformed local registry entries are discarded", () => {
  assert.deepEqual(normalizeReceivedQrRegistry({
    "12": ["RY00042", "bad/sku"],
    "not-a-shop": ["BR00001"],
    "0": ["XX00001"],
  }), { "12": ["RY00042"] })
})
