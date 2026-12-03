"use client"

import { useCallback, useRef, useState } from "react"
import { BarcodeScannerModal } from "@/components/crm/BarcodeScannerModal"
import { Camera } from "lucide-react"
import { Button } from "@/components/shared/ui/button"
import { getQrIdentityKey, parseQrCode } from "@/lib/qr-code"
import { getLocalDB } from "@/lib/local-db/db"
import { checkLocalRevisionShop } from "@/lib/revision-offline"
import { checkQrShop } from "@/app/actions/qr"
import { processRevisionLabel, type RevisionScanTransaction } from "@/lib/revision-label-scan"
import type { RevisionScanResult } from "@/lib/inventory-revision"

type RevisionLabelScannerProps = {
  shopId: string | null
  onScan: (sku: string, shopSeqId: number | null) => RevisionScanTransaction
  checkedSkus: Set<string>
  checkedQrIdentities: Set<string>
  stats: { total: number; checked: number; remaining: number }
}

function scanResultMessage(result: RevisionScanResult, sku: string): string {
  if (result.status === "not_found") return "Не найдено на складе: " + sku
  if (result.status === "ambiguous") {
    const names = result.candidates.slice(0, 3).map((product) => product.name).join(" · ")
    return names
      ? `Несколько товаров с артикулом ${sku}: ${names}. Уточните товар вручную.`
      : `Несколько товаров с артикулом ${sku}. Уточните товар вручную.`
  }
  return (result.status === "checked" ? "Отмечено: " : "Уже проверено: ") + result.product.name
}

export function RevisionLabelScanner({
  onScan,
  checkedSkus,
  checkedQrIdentities,
  stats,
  shopId,
}: RevisionLabelScannerProps) {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState("")
  const pendingIdentitiesRef = useRef(new Set<string>())
  const latestScanRef = useRef(0)

  const handleScan = useCallback(async (raw: string) => {
    const parsed = parseQrCode(raw)
    if (!parsed.sku) {
      const message = "В коде этикетки не найден артикул"
      setStatus(message)
      return
    }

    const sku = parsed.sku.trim().toLocaleUpperCase("ru-RU")
    const identityKey = getQrIdentityKey(sku, parsed.shopSeqId)
    if (pendingIdentitiesRef.current.has(identityKey)) {
      setStatus("Эта этикетка ещё проверяется")
      return
    }
    pendingIdentitiesRef.current.add(identityKey)
    const scanId = ++latestScanRef.current
    try {
      const outcome = await processRevisionLabel(
        { ...parsed, sku },
        onScan,
        async (seqId, scannedSku) => {
          if (!shopId) return { ok: false, reason: "unauthorized" }
          try {
            const db = await getLocalDB()
            const settings = await db.get("shop_settings", shopId)
            const ownSeqId = typeof settings?.seq_id === "number" ? settings.seq_id : null
            if (ownSeqId === seqId) return checkLocalRevisionShop(seqId, ownSeqId)
          } catch {
            // Fall through to the server check when the local cache is unavailable.
          }
          if (!navigator.onLine) return { ok: false, reason: "verification_failed" }
          return checkQrShop(seqId, scannedSku)
        },
        (result, pending) => {
          setStatus(scanResultMessage(result, sku) + (pending ? " · проверка магазина…" : ""))
        },
      )
      if (outcome.kind === "unmatched") {
        if (scanId === latestScanRef.current) setStatus(scanResultMessage(outcome.result, sku))
        return
      }
      if (outcome.kind === "rejected") {
        const prefix = outcome.rolledBack ? "Отметка отменена. " : ""
        const message = outcome.reason === "foreign_shop"
          ? prefix + "Этикетка от другого магазина."
          : prefix + (outcome.reason === "unauthorized"
            ? "Сессия не подтверждена. Войдите снова и повторите сканирование."
            : "Не удалось проверить магазин. Повторите сканирование.")
        // A late rejection must still be visible; late successes must not
        // replace the status of a more recently scanned label.
        setStatus(message)
        return
      }
      const result = outcome.result
      const message = scanResultMessage(result, sku)
      if (scanId === latestScanRef.current) setStatus(message)
    } finally {
      pendingIdentitiesRef.current.delete(identityKey)
    }
  }, [onScan, shopId])

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="h-9 w-9 shrink-0"
        title="Сканировать этикетку"
        aria-label="Сканировать этикетку"
        onClick={() => {
          setStatus("")
          setOpen(true)
        }}
      >
        <Camera className="h-4 w-4 text-primary" />
      </Button>
      {open && (
        <>
          <BarcodeScannerModal
            continuousScan
            checkedSkus={checkedSkus}
            checkedQrIdentities={checkedQrIdentities}
            revisionStats={stats}
            onClose={() => setOpen(false)}
            onScan={(raw) => { void handleScan(raw) }}
          />
          {status && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-none fixed inset-x-4 bottom-36 z-[120] mx-auto max-w-md rounded-lg border border-white/15 bg-black/85 px-4 py-3 text-center text-sm text-white shadow-xl"
            >
              {status}
            </div>
          )}
        </>
      )}
    </>
  )
}
