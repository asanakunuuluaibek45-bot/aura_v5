import { checkQrShop, type QrShopCheck } from "@/app/actions/qr"
import { getActiveLocalShopId, getLocalDB, getMeta, setMeta } from "@/lib/local-db/db"
import { checkLocalRevisionShop } from "@/lib/revision-offline"
import type { Product } from "@/lib/types"
import {
  canAcceptReceivedQrFromCache,
  hasReceivedQrIdentity,
  mergeReceivedQrIdentities,
  type ReceivedQrIdentity,
  type ReceivedQrRegistry,
} from "@/lib/qr-origin-registry-core"

export {
  canAcceptReceivedQrFromCache,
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

async function canUseReceivedQrCache(
  shopId: string,
  shopSeqId: number,
  sku: string,
): Promise<boolean> {
  try {
    const registry = await getMeta<ReceivedQrRegistry>(registryKey(shopId), {})
    if (!hasReceivedQrIdentity(registry, shopSeqId, sku)) return false

    const db = await getLocalDB()
    const keys = [...new Set([sku, sku.toLocaleLowerCase("ru-RU")])]
    const products = (await Promise.all(
      keys.map((key) => db.getAllFromIndex("products", "sku", key) as Promise<Product[]>),
    )).flat()
    return canAcceptReceivedQrFromCache(registry, products, shopId, shopSeqId, sku)
  } catch {
    return false
  }
}

/**
 * Own labels use the local shop number. For a received label, check the exact
 * local receipt and the authenticated server in parallel; the server's explicit
 * foreign-shop result always wins over a stale local receipt.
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

  let shopId = requestedShopId
  if (!shopId) shopId = await getActiveLocalShopId()
  if (shopId) {
    try {
      const db = await getLocalDB()
      const settings = await db.get("shop_settings", shopId)
      if (settings?.seq_id === shopSeqId) {
        return checkLocalRevisionShop(shopSeqId, settings.seq_id)
      }
    } catch {
      // Continue to the authenticated server check or exact offline cache.
    }
  }

  const serverCheckPromise: Promise<QrShopCheck | null> =
    typeof navigator !== "undefined" && navigator.onLine
      ? checkQrShop(shopSeqId, sku).catch(() => null)
      : Promise.resolve(null)
  const cacheCheckPromise = shopId
    ? canUseReceivedQrCache(shopId, shopSeqId, sku)
    : Promise.resolve(false)
  const [serverCheck, cachedMatch] = await Promise.all([serverCheckPromise, cacheCheckPromise])

  if (serverCheck?.ok) return serverCheck
  if (
    serverCheck
    && (serverCheck.reason === "foreign_shop" || serverCheck.reason === "unauthorized")
  ) {
    return serverCheck
  }
  if (cachedMatch) return { ok: true, shopSeqId, shopName: null }
  if (serverCheck) return serverCheck

  return { ok: false, reason: "verification_failed" }
}
