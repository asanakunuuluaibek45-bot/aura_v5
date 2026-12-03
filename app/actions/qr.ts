"use server"

import { getRequestCrmContext } from "@/lib/supabase/request-context"

export type QrShopCheck =
  | { ok: true; shopSeqId: number | null; shopName: string | null }
  | {
      ok: false
      reason: "foreign_shop"
      scannedSeqId: number
      ownSeqId: number
      ownShopName: string | null
    }
  | { ok: false; reason: "verification_failed" }
  | { ok: false; reason: "unauthorized" }

/**
 * Проверяет исходный магазин QR-метки и разрешает чужой номер только для
 * конкретного товара с подтверждённым перемещением в активный филиал.
 */
export async function checkQrShop(shopSeqId: number, sku: string): Promise<QrShopCheck> {
  // Текущий магазин (учитывает имперсонацию super_admin через current_shop_id()).
  const { supabase, user, shopId } = await getRequestCrmContext()
  if (!user) return { ok: false, reason: "unauthorized" }

  if (!shopId) return { ok: true, shopSeqId: null, shopName: null }
  if (!Number.isSafeInteger(shopSeqId) || shopSeqId <= 0) {
    return { ok: false, reason: "unauthorized" }
  }
  const normalizedSku = typeof sku === "string" ? sku.trim().toUpperCase() : ""
  if (!/^[A-Z]{2}\d{1,8}$/.test(normalizedSku)) {
    return { ok: false, reason: "unauthorized" }
  }

  const { data: own, error } = await supabase
    .from("shop_settings")
    .select("seq_id, shop_name")
    .eq("shop_id", shopId)
    .maybeSingle()

  if (error) {
    console.error("[qr] own shop lookup error:", error.message)
    return { ok: false, reason: "verification_failed" }
  }

  const ownRow = own as { seq_id: number | null; shop_name: string | null } | null
  if (!ownRow || !Number.isSafeInteger(ownRow.seq_id) || ownRow.seq_id === null || ownRow.seq_id <= 0) {
    return { ok: false, reason: "verification_failed" }
  }
  if (ownRow.seq_id === shopSeqId) {
    return { ok: true, shopSeqId: ownRow.seq_id, shopName: ownRow.shop_name ?? null }
  }

  const { data: transferred, error: transferError } = await supabase.rpc(
    "is_received_branch_product_qr",
    {
      _sku: normalizedSku,
      _qr_shop_seq_id: shopSeqId,
    },
  )
  if (transferError) {
    console.error("[qr] transferred product verification failed:", transferError.message)
    return {
      ok: false,
      reason: "verification_failed",
    }
  }
  if (transferred === true) {
    return { ok: true, shopSeqId, shopName: ownRow.shop_name ?? null }
  }

  return {
    ok: false,
    reason: "foreign_shop",
    scannedSeqId: shopSeqId,
    ownSeqId: ownRow.seq_id,
    ownShopName: ownRow.shop_name ?? null,
  }
}
