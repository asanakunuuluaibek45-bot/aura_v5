import type { RevisionScanResult } from "@/lib/inventory-revision"
import type { QrShopCheck } from "@/app/actions/qr"

export type RevisionScanTransaction = {
  result: RevisionScanResult
  confirm: () => void
  rollback: () => boolean
}

export type RevisionLabelOutcome =
  | { kind: "accepted"; result: RevisionScanResult }
  | { kind: "unmatched"; result: Extract<RevisionScanResult, { status: "not_found" | "ambiguous" }> }
  | {
      kind: "rejected"
      result: RevisionScanResult
      reason: "foreign_shop" | "unauthorized" | "validation_error"
      rolledBack: boolean
      check?: QrShopCheck
    }

/** Owns only tentative marks created by scanning, never earlier/manual marks. */
export function createRevisionScanTracker() {
  const pending = new Map<string, symbol>()
  return {
    begin(productId: string, introduced: boolean) {
      const token = Symbol(productId)
      if (introduced) pending.set(productId, token)
      const release = () => {
        if (!introduced || pending.get(productId) !== token) return false
        pending.delete(productId)
        return true
      }
      return { confirm: release, rollback: release }
    },
    invalidate: (productId: string) => pending.delete(productId),
    isPending: (productId: string) => pending.has(productId),
    reset: () => pending.clear(),
    get pendingCount() { return pending.size },
  }
}

/** Local lookup/mark happens synchronously, before the first server await. */
export async function processRevisionLabel(
  label: { sku: string; shopSeqId: number | null },
  begin: (sku: string, shopSeqId: number | null) => RevisionScanTransaction,
  validateShop: (shopSeqId: number, sku: string) => Promise<QrShopCheck>,
  onLocal?: (result: RevisionScanResult, pending: boolean) => void,
): Promise<RevisionLabelOutcome> {
  const transaction = begin(label.sku, label.shopSeqId)
  const isUnmatched = transaction.result.status === "not_found" || transaction.result.status === "ambiguous"
  onLocal?.(transaction.result, !isUnmatched && label.shopSeqId !== null)

  if (transaction.result.status === "not_found" || transaction.result.status === "ambiguous") {
    return { kind: "unmatched", result: transaction.result }
  }

  if (label.shopSeqId === null) {
    transaction.confirm()
    return { kind: "accepted", result: transaction.result }
  }

  let check: QrShopCheck
  try {
    check = await validateShop(label.shopSeqId, label.sku)
  } catch {
    return {
      kind: "rejected",
      result: transaction.result,
      reason: "validation_error",
      rolledBack: transaction.rollback(),
    }
  }

  if (check.ok) {
    transaction.confirm()
    return { kind: "accepted", result: transaction.result }
  }

  return {
    kind: "rejected",
    result: transaction.result,
    reason: check.reason === "verification_failed" ? "validation_error" : check.reason,
    check,
    rolledBack: transaction.rollback(),
  }
}
