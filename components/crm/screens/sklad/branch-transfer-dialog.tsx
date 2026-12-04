"use client"

import { useCallback, useMemo, useRef, useState, useTransition } from "react"
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Camera, Check, LoaderCircle, Plus, RotateCcw, X } from "lucide-react"
import { toast } from "sonner"
import { BarcodeScannerModal } from "@/components/crm/BarcodeScannerModal"
import { ProductSearch } from "@/components/crm/product-search"
import { Button } from "@/components/shared/ui/button"
import { Input } from "@/components/shared/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/shared/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/shared/ui/select"
import {
  cancelBranchTransferItems,
  getBranchTransferDetails,
  getBranchTransfers,
  receiveBranchTransferItems,
  resolveBranchTransferScan,
  startBranchTransfer,
  type BranchTransferDetails,
  type BranchTransferStatus,
  type BranchTransferSummary,
} from "@/app/actions/transfers"
import { getProductsByIds } from "@/app/actions/products"
import type { BranchContext } from "@/lib/supabase/current-shop"
import type { Product } from "@/lib/types"
import { parseQrCode } from "@/lib/qr-code"
import { rememberReceivedQrIdentities } from "@/lib/qr-origin-registry"
import { isSearchReady, normalizeText, parseProductSearchQuery } from "@/lib/product-search"
import { useOnline } from "@/hooks/use-online"

type TransferMode = "send" | "receive" | "cancel"
type ScannedProduct = { id: string; sku: string; name: string; qrShopSeqId: number | null }
type PendingProductScan = {
  key: string
  sku: string
  candidates: Pick<ManualSearchCandidate, "id" | "sku" | "name">[]
}
type ManualSearchCandidate = {
  id: string
  sku: string
  name: string
  weight: number
  qrShopSeqId: number | null
  searchable: string
}

function matchesManualSearch(candidate: ManualSearchCandidate, query: string): boolean {
  const parsed = parseProductSearchQuery(query)
  if (parsed.kind === "weight") return Math.abs(candidate.weight - parsed.value) < 0.005
  if (parsed.kind !== "text") return false
  return candidate.searchable.includes(parsed.value)
}

function candidateFromProduct(product: Product): ManualSearchCandidate | null {
  const sku = product.sku?.trim().toUpperCase()
  if (!sku) return null
  return {
    id: product.id,
    sku,
    name: product.name,
    weight: Number(product.weight) || 0,
    qrShopSeqId: product.shop_seq_id ?? null,
    searchable: normalizeText([
      product.name,
      product.sku,
      product.category,
      product.metal,
      product.size,
      product.supplier_name,
    ].filter(Boolean).join(" ")),
  }
}

function getScanSuggestions(
  candidates: ManualSearchCandidate[],
  sku: string,
  qrShopSeqId: number | null,
): Pick<ManualSearchCandidate, "id" | "sku" | "name">[] {
  const exact = candidates.filter((candidate) => candidate.sku === sku)
  const originMatches = qrShopSeqId === null
    ? exact
    : exact.filter((candidate) => candidate.qrShopSeqId === qrShopSeqId)
  const similar = candidates.filter(
    (candidate) => candidate.sku !== sku &&
      (candidate.sku.startsWith(sku) || sku.startsWith(candidate.sku)),
  )
  return [...new Map(
    [...originMatches, ...exact, ...similar].map((candidate) => [candidate.id, candidate]),
  ).values()].slice(0, 4)
}

function statusLabel(status: BranchTransferStatus): string {
  switch (status) {
    case "in_transit": return "В пути"
    case "partially_received": return "Принято частично"
    case "partially_cancelled": return "Частично отменено"
    case "received": return "Получено"
    case "cancelled": return "Отменено"
  }
}

function formatTransferDate(value: string): string {
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp)
    ? new Date(timestamp).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" })
    : "Дата неизвестна"
}

function makeRequestId(): string {
  if (!globalThis.crypto?.randomUUID) {
    throw new Error("Устройство не поддерживает безопасную отправку запроса. Обновите браузер.")
  }
  return globalThis.crypto.randomUUID()
}

export function BranchTransferDialog({
  context,
  products,
  onProductSaved,
}: {
  context: BranchContext
  products: Product[]
  onProductSaved?: (product: Product) => void
}) {
  const online = useOnline()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<TransferMode>("send")
  const [transfers, setTransfers] = useState<BranchTransferSummary[]>([])
  const [details, setDetails] = useState<BranchTransferDetails | null>(null)
  const [selectedTransferId, setSelectedTransferId] = useState("")
  const [destinationShopId, setDestinationShopId] = useState("")
  const [scannedProducts, setScannedProducts] = useState<ScannedProduct[]>([])
  const [pendingProductScans, setPendingProductScans] = useState<PendingProductScan[]>([])
  const [manualQuery, setManualQuery] = useState("")
  const [reason, setReason] = useState("")
  const [statusMessage, setStatusMessage] = useState("")
  const [scannerOpen, setScannerOpen] = useState(false)
  const [loadingTransfers, setLoadingTransfers] = useState(false)
  const [pending, startTransition] = useTransition()
  const pendingScansRef = useRef(new Set<string>())
  const selectedProductIdsRef = useRef(new Set<string>())
  const scanGenerationRef = useRef(0)
  const operationRunningRef = useRef(false)
  const sendRequestIdRef = useRef<string | null>(null)
  const receiveRequestIdRef = useRef<string | null>(null)
  const cancelRequestIdRef = useRef<string | null>(null)

  const activeShopId = context.activeShopId
  const branches = useMemo(
    () => context.branches.filter((branch) => branch.businessId === context.businessId),
    [context.branches, context.businessId],
  )
  const destinationBranches = branches.filter((branch) => branch.shopId !== activeShopId)
  const incomingTransfers = transfers.filter(
    (transfer) =>
      transfer.destinationShopId === activeShopId &&
      transfer.inTransitCount > 0,
  )
  const outgoingTransfers = transfers.filter(
    (transfer) =>
      transfer.sourceShopId === activeShopId &&
      transfer.inTransitCount > 0,
  )
  const remainingItems = useMemo(
    () => details?.items.filter((item) => item.status === "in_transit") ?? [],
    [details],
  )
  const manualCandidates = useMemo(() => {
    if (mode === "send") {
      return products
        .filter((product) => product.status === "in_stock" && !product.deleted_at)
        .map(candidateFromProduct)
        .filter((candidate): candidate is ManualSearchCandidate => candidate !== null)
    }
    return remainingItems
      .filter((item) => item.sku)
      .map((item) => ({
        id: item.productId,
        sku: item.sku!.trim().toUpperCase(),
        name: item.productName,
        weight: item.weight,
        qrShopSeqId: item.qrShopSeqId,
        searchable: normalizeText(`${item.productName} ${item.sku}`),
      }))
  }, [mode, products, remainingItems])
  const matchingManualCandidates = useMemo(() => {
    if (!isSearchReady(manualQuery, 3)) return []
    const alreadySelected = new Set(scannedProducts.map((product) => product.id))
    return manualCandidates
      .filter((candidate) => !alreadySelected.has(candidate.id) && matchesManualSearch(candidate, manualQuery))
      .slice(0, 10)
  }, [manualCandidates, manualQuery, scannedProducts])
  const partialReceipt = mode === "receive" && scannedProducts.length < remainingItems.length
  const canSubmit =
    online &&
    !pending &&
    pendingProductScans.length === 0 &&
    pendingScansRef.current.size === 0 &&
    scannedProducts.length > 0 &&
    (mode !== "send" || Boolean(destinationShopId)) &&
    (mode !== "receive" || (Boolean(selectedTransferId) && (!partialReceipt || Boolean(reason.trim())))) &&
    (mode !== "cancel" || (Boolean(selectedTransferId) && Boolean(reason.trim())))

  const refreshTransfers = useCallback(async () => {
    setLoadingTransfers(true)
    try {
      setTransfers(await getBranchTransfers())
    } catch (error) {
      const message = error instanceof Error ? error.message : "Не удалось загрузить перемещения"
      setStatusMessage(message)
      toast.error(message)
    } finally {
      setLoadingTransfers(false)
    }
  }, [])

  const resetOperation = useCallback(() => {
    setDetails(null)
    setSelectedTransferId("")
    setScannedProducts([])
    setPendingProductScans([])
    setManualQuery("")
    setReason("")
    setStatusMessage("")
    scanGenerationRef.current += 1
    pendingScansRef.current.clear()
    selectedProductIdsRef.current.clear()
    sendRequestIdRef.current = null
    receiveRequestIdRef.current = null
    cancelRequestIdRef.current = null
  }, [])

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && pending) return
    setOpen(nextOpen)
    if (nextOpen) {
      setMode("send")
      resetOperation()
      void refreshTransfers()
    } else {
      setScannerOpen(false)
    }
  }

  const handleModeChange = (nextMode: TransferMode) => {
    if (pending) return
    setMode(nextMode)
    resetOperation()
  }

  const handleSelectTransfer = (transferId: string) => {
    if (!transferId || pending) return
    setSelectedTransferId(transferId)
    setDetails(null)
    setScannedProducts([])
    setPendingProductScans([])
    setManualQuery("")
    scanGenerationRef.current += 1
    pendingScansRef.current.clear()
    selectedProductIdsRef.current.clear()
    setReason("")
    setStatusMessage("")
    receiveRequestIdRef.current = null
    cancelRequestIdRef.current = null
    startTransition(async () => {
      try {
        const nextDetails = await getBranchTransferDetails(transferId)
        setDetails(nextDetails)
        setStatusMessage("")
      } catch (error) {
        const message = error instanceof Error ? error.message : "Не удалось открыть перемещение"
        setStatusMessage(message)
        toast.error(message)
      }
    })
  }

  const handleProductLookup = useCallback(async (skuValue: string, qrShopSeqId: number | null) => {
    if (pending || operationRunningRef.current) return false
    const sku = skuValue.trim().toUpperCase()
    if (!sku) {
      setStatusMessage("В QR-коде не найден артикул товара.")
      return false
    }
    if (mode !== "send" && !selectedTransferId) {
      setStatusMessage("Сначала выберите перемещение.")
      return false
    }
    const generation = scanGenerationRef.current
    const scanKey = `${generation}:${qrShopSeqId ?? "legacy"}:${sku}`
    if (pendingScansRef.current.has(scanKey)) return false
    pendingScansRef.current.add(scanKey)
    const suggestions = getScanSuggestions(manualCandidates, sku, qrShopSeqId)
    setPendingProductScans((current) => [...current, { key: scanKey, sku, candidates: suggestions }])
    setStatusMessage("Проверяю QR-код на сервере…")
    try {
      const result = await resolveBranchTransferScan(
        sku,
        qrShopSeqId,
        mode === "send" ? null : selectedTransferId,
      )
      if (generation !== scanGenerationRef.current) return false
      if (result.kind === "ambiguous") {
        setManualQuery(sku)
        setStatusMessage("Сервер нашёл несколько изделий. Выберите подходящее в списке ниже.")
        return false
      }
      if (result.kind === "not_found") {
        setStatusMessage(mode === "send"
          ? "Товар не найден в остатках активного филиала или QR-код не совпадает."
          : "Этот товар не входит в выбранное перемещение либо уже обработан.")
        return false
      }
      if (mode === "send" && result.product.status !== "source_stock") {
        setStatusMessage("Отправлять можно только товар из остатка активного филиала.")
        return false
      }
      if (mode !== "send" && result.product.status !== "in_transit") {
        setStatusMessage("Этот товар уже не находится в пути.")
        return false
      }
      if (selectedProductIdsRef.current.has(result.product.id)) {
        setStatusMessage(`Уже добавлен: ${result.product.name}`)
        return false
      }
      selectedProductIdsRef.current.add(result.product.id)
      setScannedProducts((current) => [
        ...current,
        {
          id: result.product.id,
          sku: result.product.sku,
          name: result.product.name,
          qrShopSeqId: qrShopSeqId ??
            manualCandidates.find((candidate) => candidate.id === result.product.id)?.qrShopSeqId ??
            null,
        },
      ])
      sendRequestIdRef.current = null
      receiveRequestIdRef.current = null
      cancelRequestIdRef.current = null
      setStatusMessage(`Добавлен: ${result.product.name}`)
      return true
    } catch (error) {
      if (generation !== scanGenerationRef.current) return false
      const message = error instanceof Error ? error.message : "Не удалось проверить QR-код"
      setStatusMessage(message)
      toast.error(message)
      return false
    } finally {
      pendingScansRef.current.delete(scanKey)
      setPendingProductScans((current) => current.filter((scan) => scan.key !== scanKey))
    }
  }, [manualCandidates, mode, pending, selectedTransferId])

  const handleScan = useCallback(async (rawValue: string) => {
    const parsed = parseQrCode(rawValue)
    const sku = parsed.sku.trim().toUpperCase()
    if (!sku) {
      setStatusMessage("В QR-коде не найден артикул товара.")
      return
    }
    await handleProductLookup(sku, parsed.shopSeqId)
  }, [handleProductLookup])

  const handleManualSelect = (candidate: ManualSearchCandidate) => {
    void handleProductLookup(candidate.sku, candidate.qrShopSeqId).then((added) => {
      if (added) setManualQuery("")
    })
  }

  const removeScannedProduct = (productId: string) => {
    selectedProductIdsRef.current.delete(productId)
    setScannedProducts((current) => current.filter((product) => product.id !== productId))
    sendRequestIdRef.current = null
    receiveRequestIdRef.current = null
    cancelRequestIdRef.current = null
  }

  const handleSubmit = () => {
    if (!canSubmit) return
    operationRunningRef.current = true
    scanGenerationRef.current += 1
    pendingScansRef.current.clear()
    setStatusMessage("")
    let operationSucceeded = false
    startTransition(async () => {
      try {
        if (mode === "send") {
          sendRequestIdRef.current ??= makeRequestId()
          const transferId = await startBranchTransfer(
            destinationShopId,
            scannedProducts.map((product) => product.id),
            sendRequestIdRef.current,
          )
          sendRequestIdRef.current = null
          setScannedProducts([])
          selectedProductIdsRef.current.clear()
          setStatusMessage(`Отправка подтверждена. Перемещение ${transferId.slice(0, 8)} создано.`)
          toast.success("Товары отмечены «В пути»")
          operationSucceeded = true
        } else if (mode === "receive") {
          receiveRequestIdRef.current ??= makeRequestId()
          const receivedProductIds = scannedProducts.map((product) => product.id)
          const scannedQrIdentities = scannedProducts
            .filter((product): product is ScannedProduct & { qrShopSeqId: number } => product.qrShopSeqId !== null)
            .map((product) => ({ shopSeqId: product.qrShopSeqId, sku: product.sku }))
          await receiveBranchTransferItems(
            selectedTransferId,
            receivedProductIds,
            receiveRequestIdRef.current,
            reason.trim(),
          )
          receiveRequestIdRef.current = null
          let receivedProducts: Product[] = []
          try {
            receivedProducts = await getProductsByIds(receivedProductIds)
            receivedProducts.forEach((product) => onProductSaved?.(product))
          } catch (error) {
            console.warn("[branch-transfer] received products could not refresh local cache:", error)
          }
          const refreshedQrIdentities = receivedProducts
            .filter(
              (product): product is Product & { shop_seq_id: number; sku: string } =>
                product.shop_seq_id != null && typeof product.sku === "string" && product.sku.length > 0,
            )
            .map((product) => ({ shopSeqId: product.shop_seq_id, sku: product.sku }))
          try {
            await rememberReceivedQrIdentities(
              activeShopId,
              refreshedQrIdentities.length > 0 ? refreshedQrIdentities : scannedQrIdentities,
            )
          } catch (error) {
            console.warn("[branch-transfer] received QR identity could not be cached locally:", error)
          }
          setScannedProducts([])
          selectedProductIdsRef.current.clear()
          setReason("")
          setStatusMessage("Приёмка подтверждена.")
          toast.success("Товары приняты")
          operationSucceeded = true
          try {
            setDetails(await getBranchTransferDetails(selectedTransferId))
          } catch {
            setStatusMessage("Приёмка сохранена. Не удалось обновить карточку перемещения.")
          }
        } else {
          cancelRequestIdRef.current ??= makeRequestId()
          await cancelBranchTransferItems(
            selectedTransferId,
            scannedProducts.map((product) => product.id),
            cancelRequestIdRef.current,
            reason.trim(),
          )
          cancelRequestIdRef.current = null
          setScannedProducts([])
          selectedProductIdsRef.current.clear()
          setReason("")
          setStatusMessage("Возврат и отмена записаны в аудит.")
          toast.success("Возврат подтверждён")
          operationSucceeded = true
          try {
            setDetails(await getBranchTransferDetails(selectedTransferId))
          } catch {
            setStatusMessage("Возврат сохранён. Не удалось обновить карточку перемещения.")
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "Не удалось выполнить операцию"
        setStatusMessage(message)
        toast.error(message)
      } finally {
        operationRunningRef.current = false
      }
      if (operationSucceeded) await refreshTransfers()
    })
  }

  const transferOptions = mode === "receive" ? incomingTransfers : outgoingTransfers

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogTrigger
          render={
            <Button type="button" variant="outline" className="gap-2" disabled={!online}>
              <ArrowLeftRight className="h-4 w-4" />
              Перемещения
            </Button>
          }
        />
        <DialogContent className="max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] overflow-y-auto p-4 sm:max-h-[88dvh] sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Перемещение товаров</DialogTitle>
            <DialogDescription>
              Сканирование добавляет товары в список; остатки меняются только после подтверждения.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-3 gap-2 rounded-xl bg-muted/50 p-1">
            <ModeButton mode="send" current={mode} disabled={pending} onClick={handleModeChange}>
              <ArrowUpFromLine className="h-4 w-4" />
              Отправка
            </ModeButton>
            <ModeButton mode="receive" current={mode} disabled={pending} onClick={handleModeChange}>
              <ArrowDownToLine className="h-4 w-4" />
              Приёмка
            </ModeButton>
            <ModeButton mode="cancel" current={mode} disabled={pending} onClick={handleModeChange}>
              <RotateCcw className="h-4 w-4" />
              Возврат
            </ModeButton>
          </div>

          {mode === "send" ? (
            <div className="space-y-4">
              <div className="space-y-1.5 text-sm">
                <span id="transfer-destination-label" className="font-medium">Филиал-получатель</span>
                <Select
                  value={destinationShopId || null}
                  onValueChange={(value) => {
                    if (typeof value !== "string") return
                    setDestinationShopId(value)
                    sendRequestIdRef.current = null
                  }}
                >
                  <SelectTrigger
                    disabled={pending || destinationBranches.length === 0}
                    aria-labelledby="transfer-destination-label"
                    className="h-auto min-h-11 w-full max-w-full items-center whitespace-normal py-2 [&_*]:whitespace-normal"
                  >
                    <SelectValue
                      placeholder="Выберите филиал"
                      className="min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]"
                    />
                  </SelectTrigger>
                  <SelectContent align="start" className="max-h-[min(60dvh,24rem)] w-(--anchor-width)">
                    {destinationBranches.map((branch) => (
                      <SelectItem key={branch.shopId} value={branch.shopId}>
                        <span className="min-w-0 whitespace-normal break-words leading-snug [overflow-wrap:anywhere]">
                          {branch.shopName?.trim() || "Филиал без названия"}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <ScanButton
                disabled={!online || pending}
                onClick={() => setScannerOpen(true)}
                label="Сканировать товары для отправки"
              />
              <ManualProductSearch
                query={manualQuery}
                onQueryChange={setManualQuery}
                candidates={matchingManualCandidates}
                ready={isSearchReady(manualQuery, 3)}
                disabled={pending}
                onSelect={handleManualSelect}
              />
              <ScannedProductList
                products={scannedProducts}
                disabled={pending}
                onRemove={removeScannedProduct}
                emptyText="Отсканируйте товары, которые нужно отправить."
              />
              <PendingProductScans scans={pendingProductScans} />
              <Button type="button" className="w-full" disabled={!canSubmit} onClick={handleSubmit}>
                {pending ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                Подтвердить отправку · {scannedProducts.length}
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <TransferPicker
                transfers={transferOptions}
                selectedTransferId={selectedTransferId}
                mode={mode}
                loading={loadingTransfers || pending}
                onSelect={handleSelectTransfer}
              />
              {details && details.id === selectedTransferId && (
                <>
                  <div className="rounded-xl border border-border bg-muted/20 p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="min-w-0 font-medium break-words [overflow-wrap:anywhere]">
                        {details.sourceShopName?.trim() || `Филиал ${details.sourceShopId.slice(0, 8)}`}
                        {" → "}
                        {details.destinationShopName?.trim() || `Филиал ${details.destinationShopId.slice(0, 8)}`}
                      </p>
                      <span className="rounded-full bg-muted px-2.5 py-1 text-xs">
                        {statusLabel(details.status)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {details.items.length} товаров · {remainingItems.length} в пути · {formatTransferDate(details.createdAt)}
                    </p>
                  </div>
                  <ScanButton
                    disabled={!online || pending || remainingItems.length === 0}
                    onClick={() => setScannerOpen(true)}
                    label={mode === "receive" ? "Сканировать полученные товары" : "Сканировать возвращённые товары"}
                  />
                  <ManualProductSearch
                    query={manualQuery}
                    onQueryChange={setManualQuery}
                    candidates={matchingManualCandidates}
                    ready={isSearchReady(manualQuery, 3)}
                    disabled={pending || remainingItems.length === 0}
                    onSelect={handleManualSelect}
                  />
                  <ScannedProductList
                    products={scannedProducts}
                    disabled={pending}
                    onRemove={removeScannedProduct}
                    emptyText={mode === "receive"
                      ? "Отсканируйте фактически полученные товары."
                      : "Отсканируйте товары, физически возвращённые отправителю."}
                  />
                  <PendingProductScans scans={pendingProductScans} />
                  {mode === "receive" && partialReceipt && (
                    <label className="block space-y-1.5 text-sm">
                      <span className="font-medium">Причина расхождения</span>
                      <Input
                        value={reason}
                        maxLength={500}
                        onChange={(event) => {
                          setReason(event.target.value)
                          receiveRequestIdRef.current = null
                        }}
                        placeholder="Например, часть товара ещё не поступила"
                      />
                    </label>
                  )}
                  {mode === "cancel" && (
                    <label className="block space-y-1.5 text-sm">
                      <span className="font-medium">Причина возврата</span>
                      <Input
                        value={reason}
                        maxLength={500}
                        onChange={(event) => {
                          setReason(event.target.value)
                          cancelRequestIdRef.current = null
                        }}
                        placeholder="Например, товар физически вернули отправителю"
                      />
                    </label>
                  )}
                  <Button type="button" className="w-full" disabled={!canSubmit} onClick={handleSubmit}>
                    {pending ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                    {mode === "receive"
                      ? `Подтвердить приёмку · ${scannedProducts.length}`
                      : `Подтвердить возврат · ${scannedProducts.length}`}
                  </Button>
                </>
              )}
            </div>
          )}

          {!online && (
            <p className="text-xs text-muted-foreground" role="status">
              Перемещения доступны только при подключении к интернету.
            </p>
          )}
          {statusMessage && (
            <p className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm" role="status" aria-live="polite">
              {statusMessage}
            </p>
          )}
        </DialogContent>
      </Dialog>
      {scannerOpen && (
        <BarcodeScannerModal
          continuousScan
          onClose={() => setScannerOpen(false)}
          onScan={(rawValue) => { void handleScan(rawValue) }}
        />
      )}
    </>
  )
}

function ModeButton({
  mode,
  current,
  disabled,
  onClick,
  children,
}: {
  mode: TransferMode
  current: TransferMode
  disabled: boolean
  onClick: (mode: TransferMode) => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={mode === current}
      disabled={disabled}
      onClick={() => onClick(mode)}
      className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors disabled:opacity-50 sm:text-sm ${
        mode === current ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
      }`}
    >
      {children}
    </button>
  )
}

function ManualProductSearch({
  query,
  onQueryChange,
  candidates,
  ready,
  disabled,
  onSelect,
}: {
  query: string
  onQueryChange: (query: string) => void
  candidates: ManualSearchCandidate[]
  ready: boolean
  disabled: boolean
  onSelect: (candidate: ManualSearchCandidate) => void
}) {
  return (
    <section className="space-y-2 rounded-xl border border-border/70 bg-muted/20 p-3">
      <div>
        <h3 className="text-sm font-semibold">Или найдите товар вручную</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">По названию, артикулу или точному весу, например 1,25 г.</p>
      </div>
      <ProductSearch
        value={query}
        onChange={onQueryChange}
        showScanner={false}
        placeholder="Артикул, название или 1,25 г..."
        className="w-full"
        inputClassName="h-11 rounded-lg bg-background"
      />
      {query.trim() && !ready ? (
        <p className="text-xs text-muted-foreground">Введите от 3 символов или укажите вес в граммах.</p>
      ) : ready && candidates.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-3 text-sm text-muted-foreground">
          Товары не найдены. Проверьте название, артикул или вес.
        </p>
      ) : candidates.length > 0 ? (
        <ul className="max-h-56 space-y-1 overflow-y-auto">
          {candidates.map((candidate) => (
            <li key={candidate.id}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onSelect(candidate)}
                className="flex min-h-12 w-full min-w-0 items-center gap-3 rounded-lg border border-border/60 bg-background px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-primary/5 disabled:opacity-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block whitespace-normal break-words text-sm font-medium leading-snug">
                    {candidate.name}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {candidate.sku} · {candidate.weight.toLocaleString("ru-RU", { maximumFractionDigits: 3 })} г
                  </span>
                </span>
                <Plus className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

function PendingProductScans({ scans }: { scans: PendingProductScan[] }) {
  if (scans.length === 0) return null
  return (
    <ul className="space-y-1 rounded-xl border border-primary/20 bg-primary/5 p-3" role="status" aria-live="polite">
      {scans.map((scan) => (
        <li key={scan.key} className="flex min-w-0 items-start gap-2 text-sm">
          <LoaderCircle className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden="true" />
          <span className="min-w-0">
            Проверяю {scan.sku} на сервере…
            {scan.candidates.length > 0 && (
              <span className="mt-1 block text-xs text-muted-foreground">
                Похожие товары: {scan.candidates.map((candidate) => `${candidate.name} (${candidate.sku})`).join(" · ")}
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  )
}

function ScanButton({
  disabled,
  onClick,
  label,
}: {
  disabled: boolean
  onClick: () => void
  label: string
}) {
  return (
    <Button type="button" variant="outline" className="w-full justify-center gap-2" disabled={disabled} onClick={onClick}>
      <Camera className="h-4 w-4" />
      {label}
    </Button>
  )
}

function ScannedProductList({
  products,
  disabled,
  onRemove,
  emptyText,
}: {
  products: ScannedProduct[]
  disabled: boolean
  onRemove: (productId: string) => void
  emptyText: string
}) {
  if (products.length === 0) {
    return <p className="rounded-lg border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">{emptyText}</p>
  }
  return (
    <ul className="max-h-52 divide-y divide-border overflow-y-auto rounded-xl border border-border">
      {products.map((product) => (
        <li key={product.id} className="flex items-center gap-3 px-3 py-2.5">
          <span className="min-w-0 flex-1">
            <span className="block whitespace-normal break-words text-sm font-medium leading-snug [overflow-wrap:anywhere]">{product.name}</span>
            <span className="text-xs text-muted-foreground">{product.sku}</span>
          </span>
          <button
            type="button"
            disabled={disabled}
            aria-label={`Убрать ${product.name}`}
            onClick={() => onRemove(product.id)}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
}

function TransferPicker({
  transfers,
  selectedTransferId,
  mode,
  loading,
  onSelect,
}: {
  transfers: BranchTransferSummary[]
  selectedTransferId: string
  mode: Exclude<TransferMode, "send">
  loading: boolean
  onSelect: (transferId: string) => void
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">
        {mode === "receive" ? "Входящие перемещения" : "Ваши перемещения"}
      </p>
      {loading && transfers.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <LoaderCircle className="h-4 w-4 animate-spin" />
          Загружаю список…
        </p>
      ) : transfers.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">
          {mode === "receive" ? "Нет товаров, ожидающих приёмки." : "Нет перемещений с товарами в пути."}
        </p>
      ) : (
        <div className="max-h-48 space-y-2 overflow-y-auto">
          {transfers.map((transfer) => {
            const selected = transfer.id === selectedTransferId
            const counterpartName = mode === "receive"
              ? transfer.sourceShopName
              : transfer.destinationShopName
            return (
              <button
                type="button"
                key={transfer.id}
                aria-pressed={selected}
                disabled={loading}
                onClick={() => onSelect(transfer.id)}
                className={`w-full rounded-xl border p-3 text-left transition-colors disabled:opacity-60 ${
                  selected ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40"
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="min-w-0 whitespace-normal break-words text-left text-sm font-medium leading-snug [overflow-wrap:anywhere]">
                    {counterpartName?.trim() || `Филиал ${(
                      mode === "receive" ? transfer.sourceShopId : transfer.destinationShopId
                    ).slice(0, 8)}`}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{statusLabel(transfer.status)}</span>
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {transfer.inTransitCount} в пути из {transfer.itemCount} · {formatTransferDate(transfer.createdAt)}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
