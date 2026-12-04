export type ReceivedQrIdentity = {
  shopSeqId: number
  sku: string
}

export type ReceivedQrRegistry = Record<string, string[]>

export type LocalQrProduct = {
  shop_id?: string | null
  current_location_shop_id?: string | null
  shop_seq_id?: number | null
  sku?: string | null
  status?: string | null
  deleted_at?: string | null
}

const SKU_PATTERN = /^[A-Z]{2}\d{1,8}$/

function normalizeSku(value: unknown): string {
  return typeof value === "string" ? value.trim().toLocaleUpperCase("ru-RU") : ""
}

function validShopSeqId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0
}

/** Source branches are dynamic keys; no branch-specific constants need edits. */
export function normalizeReceivedQrRegistry(value: unknown): ReceivedQrRegistry {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const registry: ReceivedQrRegistry = {}
  for (const [source, valueSkus] of Object.entries(value)) {
    const shopSeqId = Number(source)
    if (!validShopSeqId(shopSeqId) || !Array.isArray(valueSkus)) continue
    const skus = [...new Set(valueSkus.map(normalizeSku).filter((sku) => SKU_PATTERN.test(sku)))]
    if (skus.length > 0) registry[String(shopSeqId)] = skus
  }
  return registry
}

export function mergeReceivedQrIdentities(
  current: unknown,
  identities: ReceivedQrIdentity[],
): ReceivedQrRegistry {
  const next = normalizeReceivedQrRegistry(current)
  for (const identity of identities) {
    if (!validShopSeqId(identity.shopSeqId)) continue
    const sku = normalizeSku(identity.sku)
    if (!SKU_PATTERN.test(sku)) continue
    const key = String(identity.shopSeqId)
    next[key] = [...new Set([...(next[key] ?? []), sku])]
  }
  return next
}

export function hasReceivedQrIdentity(
  registry: unknown,
  shopSeqId: number,
  skuValue: string,
): boolean {
  if (!validShopSeqId(shopSeqId)) return false
  const sku = normalizeSku(skuValue)
  return normalizeReceivedQrRegistry(registry)[String(shopSeqId)]?.includes(sku) ?? false
}

export function hasCurrentShopQrProduct(
  products: LocalQrProduct[],
  shopId: string,
  shopSeqId: number,
  skuValue: string,
): boolean {
  const sku = normalizeSku(skuValue)
  const matchingStock = products.filter((product) =>
    !product.deleted_at &&
    (product.current_location_shop_id ?? product.shop_id) === shopId &&
    normalizeSku(product.sku) === sku &&
    (product.status === "in_stock" || product.status === "reserved"),
  )
  return matchingStock.some((product) => product.shop_seq_id === shopSeqId) ||
    (matchingStock.length === 1 && matchingStock[0].shop_seq_id == null)
}

/** Exact QR identity already exists in active, in-stock local inventory. */
export function hasExactCurrentShopQrProduct(
  products: LocalQrProduct[],
  shopId: string,
  shopSeqId: number,
  skuValue: string,
): boolean {
  const sku = normalizeSku(skuValue)
  const matchingStock = products.filter((product) =>
    !product.deleted_at &&
    (product.current_location_shop_id ?? product.shop_id) === shopId &&
    normalizeSku(product.sku) === sku &&
    (product.status === "in_stock" || product.status === "reserved"),
  )
  return matchingStock.some((product) => product.shop_seq_id === shopSeqId) ||
    // Legacy/offline product rows may not carry the source shop's virtual
    // seq_id. A unique item physically received from another shop is still
    // the exact local stock record for this SKU and can be verified offline.
    (matchingStock.length === 1
      && matchingStock[0].shop_seq_id == null
      && Boolean(matchingStock[0].shop_id)
      && matchingStock[0].shop_id !== shopId
      && shopSeqId > 0)
}

export function canAcceptReceivedQrFromCache(
  registry: unknown,
  products: LocalQrProduct[],
  shopId: string,
  shopSeqId: number,
  sku: string,
): boolean {
  return hasReceivedQrIdentity(registry, shopSeqId, sku) &&
    hasCurrentShopQrProduct(products, shopId, shopSeqId, sku)
}
