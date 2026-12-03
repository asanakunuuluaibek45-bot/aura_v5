import { checkQrShop, type QrShopCheck } from "@/app/actions/qr"
import { getActiveLocalShopId, getLocalDB, getMeta, setMeta } from "@/lib/local-db/db"
import { checkLocalRevisionShop } from "@/lib/revision-offline"
import type { Product } from "@/lib/types"
import {
  canAcceptReceivedQrOffline,
  mergeReceivedQrIdentities,
  type ReceivedQrIdentity,
  type ReceivedQrRegistry,
} from "@/lib/qr-origin-registry-core"

export {
  canAcceptReceivedQrOffline,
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

async function canUseOfflineReceivedQr(
  shopId: string,
  shopSeqId: number,
  sku: string,
): Promise<boolean> {
  try {
    const [registry, db] = await Promise.all([
      getMeta<ReceivedQrRegistry>(registryKey(shopId), {}),
      getLocalDB(),
    ])
    const products = await db.getAll("products") as Product[]
    return canAcceptReceivedQrOffline(registry, products, shopId, shopSeqId, sku)
  } catch {
    return false
  }
}

/**
 * Own labels use the local shop number. A foreign label needs a server receipt
 * check online; offline, both its exact origin+SKU pair and local stock row must
 * have been recorded after a successful receipt.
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

  if (typeof navigator !== "undefined" && navigator.onLine) {
    try {
      return await checkQrShop(shopSeqId, sku)
    } catch {
      // A recorded receipt may still permit a safe, exact local-stock check.
    }
  }

  if (shopId && await canUseOfflineReceivedQr(shopId, shopSeqId, sku)) {
    return { ok: true, shopSeqId, shopName: null }
  }
  return { ok: false, reason: "verification_failed" }
}
