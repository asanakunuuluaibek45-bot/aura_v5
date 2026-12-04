import { checkQrShop, type QrShopCheck } from "@/app/actions/qr"
import {
  getActiveLocalShopId,
  getLocalDB,
  getMeta,
  getSavedUserSession,
  setMeta,
} from "@/lib/local-db/db"
import { checkLocalRevisionShop } from "@/lib/revision-offline"
import type { Product } from "@/lib/types"
import {
  canAcceptReceivedQrFromCache,
  hasExactCurrentShopQrProduct,
  hasReceivedQrIdentity,
  mergeReceivedQrIdentities,
  type ReceivedQrIdentity,
  type ReceivedQrRegistry,
} from "@/lib/qr-origin-registry-core"

export {
  canAcceptReceivedQrFromCache,
  hasExactCurrentShopQrProduct,
  hasCurrentShopQrProduct,
  hasReceivedQrIdentity,
  mergeReceivedQrIdentities,
  normalizeReceivedQrRegistry,
} from "@/lib/qr-origin-registry-core"
export type { ReceivedQrIdentity, ReceivedQrRegistry } from "@/lib/qr-origin-registry-core"

const REGISTRY_KEY_PREFIX = "received_qr_identities:"
const SKU_PATTERN = /^[A-Z]{2}\d{1,8}$/

function normalizeSku(value: unknown): string {
  return typeof value === "string" ? value.trim().toLocaleUpperCase("ru-RU") : ""
}

function validShopSeqId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0
}

function registryKey(shopId: string): string {
  return `${REGISTRY_KEY_PREFIX}${shopId}`
}

export async function rememberReceivedQrIdentities(
  shopId: string | null,
  identities: ReceivedQrIdentity[],
): Promise<void> {
  if (!shopId || identities.length === 0) return
  const key = registryKey(shopId)
  const current = await getMeta<ReceivedQrRegistry>(key, {})
  await setMeta(key, mergeReceivedQrIdentities(current, identities))
}

async function getLocalProductsBySku(sku: string): Promise<Product[]> {
  try {
    const db = await getLocalDB()
    const keys = [...new Set([sku, sku.toLocaleLowerCase("ru-RU")])]
    return (await Promise.all(
      keys.map((key) => db.getAllFromIndex("products", "sku", key) as Promise<Product[]>),
    )).flat()
  } catch {
    return []
  }
}

async function canUseReceivedQrCache(
  shopId: string,
  shopSeqId: number,
  sku: string,
  products: Product[],
): Promise<boolean> {
  try {
    const registry = await getMeta<ReceivedQrRegistry>(registryKey(shopId), {})
    if (!hasReceivedQrIdentity(registry, shopSeqId, sku)) return false
    return canAcceptReceivedQrFromCache(registry, products, shopId, shopSeqId, sku)
  } catch {
    return false
  }
}

async function getLocalShopId(requestedShopId: string | null): Promise<string | null> {
  if (requestedShopId && requestedShopId !== "default_shop") return requestedShopId
  try {
    const activeShopId = await getActiveLocalShopId()
    if (activeShopId && activeShopId !== "default_shop") return activeShopId
  } catch {
    // Keep checking the saved single-shop profile or the server.
  }

  // Older/single-shop accounts may not have an active branch marker yet.
  // Their saved session and scoped local inventory still identify the home shop.
  try {
    const session = await getSavedUserSession()
    const savedShopId = session?.shopId
    if (savedShopId && savedShopId !== "default_shop") return savedShopId
    const profileShopId = session?.profile?.shop_id
    return typeof profileShopId === "string" && profileShopId !== "default_shop"
      ? profileShopId
      : null
  } catch {
    return null
  }
}

/**
 * Known stock is validated locally first. Unknown QR identities are checked by
 * the authenticated server while local IndexedDB lookups run; offline mode can
 * still compare the cached shop number with the scanned number.
 */
export async function validateQrIdentity(
  requestedShopId: string | null,
  shopSeqId: number,
  skuValue: string,
): Promise<QrShopCheck> {
  const sku = normalizeSku(skuValue)
  if (!validShopSeqId(shopSeqId) || !SKU_PATTERN.test(sku)) {
    return { ok: false, reason: "unauthorized" }
  }

  const shopId = await getLocalShopId(requestedShopId)
  let ownSettings: { seq_id?: number | null; shop_name?: string | null } | undefined
  if (shopId) {
    try {
      const db = await getLocalDB()
      const settings = await db.get("shop_settings", shopId)
      ownSettings = settings
      if (settings?.seq_id === shopSeqId) {
        return checkLocalRevisionShop(shopSeqId, settings.seq_id)
      }
    } catch {
      // Continue to the authenticated server check or exact offline cache.
    }
  }

  const online = typeof navigator !== "undefined" && navigator.onLine
  const serverCheckPromise: Promise<QrShopCheck | null> =
    online
      ? checkQrShop(shopSeqId, sku).catch(() => null)
      : Promise.resolve(null)
  const localProductsPromise = getLocalProductsBySku(sku)
  const cacheCheckPromise = shopId
    ? localProductsPromise.then((products) => canUseReceivedQrCache(shopId, shopSeqId, sku, products))
    : Promise.resolve(false)
  const [localProducts, cachedMatch] = await Promise.all([localProductsPromise, cacheCheckPromise])

  if (
    shopId
    && hasExactCurrentShopQrProduct(localProducts, shopId, shopSeqId, sku)
  ) {
    return { ok: true, shopSeqId, shopName: ownSettings?.shop_name ?? null }
  }
  if (cachedMatch) return { ok: true, shopSeqId, shopName: null }

  const serverCheck = await serverCheckPromise
  if (serverCheck?.ok) return serverCheck
  if (serverCheck?.reason === "foreign_shop" || serverCheck?.reason === "unauthorized") return serverCheck
  if (
    ownSettings
    && validShopSeqId(ownSettings.seq_id ?? 0)
    && ownSettings.seq_id !== shopSeqId
  ) {
    const ownSeqId = ownSettings.seq_id as number
    return {
      ok: false,
      reason: "foreign_shop",
      scannedSeqId: shopSeqId,
      ownSeqId,
      ownShopName: ownSettings.shop_name ?? null,
    }
  }
  if (serverCheck) return serverCheck

  return { ok: false, reason: "verification_failed" }
}
