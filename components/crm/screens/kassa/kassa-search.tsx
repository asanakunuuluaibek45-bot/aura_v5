"use client"

import { useState } from "react"
import { Button } from "@/components/shared/ui/button"
import { PackageSearch, Plus, Check, X } from "lucide-react"
import { formatDate, formatSom, formatWeight } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { Product } from "@/lib/types"
import { ProductSearch, type ProductSearchScanStatus } from "@/components/crm/product-search"
import { filterProductsByQrIdentity, isSearchReady, type ProductQrIdentity } from "@/lib/product-search"

interface KassaSearchProps {
  query: string
  setQuery: (q: string) => void
  debounced: string
  results: Product[]
  visible: number
  setVisible: React.Dispatch<React.SetStateAction<number>>
  pageSize: number
  trackRef: React.RefObject<HTMLDivElement | null>
  onTrackScroll: () => void
  qtyInCart: (id: string) => number
  addToCart: (p: Product) => void
  onToggleCart?: (p: Product) => void
  onImmediateSearch: (sku: string) => void
  minQuery: number
  isAdmin: boolean
}

// Компактная карточка-строка для быстрого поиска и работы без перегрузки экрана
function ProductRow({
  p,
  inCart,
  isLoss,
  isAdmin,
  onToggleCart,
  isScanPending,
}: {
  p: Product
  inCart: number
  isLoss: boolean
  isAdmin: boolean
  onToggleCart: (p: Product) => void
  isScanPending: boolean
}) {
  const salePerGram = p.price_per_gram_sale ?? (p.weight > 0 ? p.sale_price / p.weight : null)
  const sellerPerGram = p.price_per_gram_purchase_visible ?? (p.weight > 0 && p.purchase_price_visible != null ? p.purchase_price_visible / p.weight : null)
  const purchasePerGram = p.price_per_gram_purchase ?? (p.weight > 0 ? p.purchase_price / p.weight : null)
  const isInCart = inCart > 0
  const scanBlocksAction = isScanPending && !isInCart

  return (
    <div
      role="button"
      tabIndex={scanBlocksAction ? -1 : 0}
      aria-pressed={isInCart}
      aria-disabled={scanBlocksAction}
      aria-label={isInCart ? `Убрать ${p.name} из чека` : `Добавить ${p.name} в чек`}
      title={scanBlocksAction ? "Проверяем QR-код…" : isInCart ? "В чеке · нажмите, чтобы убрать" : "Нажмите, чтобы добавить в чек"}
      onClick={scanBlocksAction ? undefined : () => onToggleCart(p)}
      onKeyDown={(event) => {
        if (!scanBlocksAction && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault()
          onToggleCart(p)
        }
      }}
      className={cn(
        "group flex min-w-0 select-none flex-col gap-2.5 rounded-xl border bg-card p-3 shadow-sm transition-all sm:p-3.5",
        scanBlocksAction
          ? "cursor-wait opacity-70"
          : "cursor-pointer hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 active:scale-[0.995]",
        isInCart
          ? "border-primary/20 bg-primary/5"
          : isLoss
            ? "border-destructive/40 bg-destructive/5"
            : "border-border/60"
      )}
    >
      <div className="flex min-w-0 items-start justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          {p.image_url && (
            <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-border/60 bg-muted sm:h-14 sm:w-14">
              <img src={p.image_url} alt={p.name} className="h-full w-full object-cover" loading="lazy" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-1.5">
              <span className="font-mono text-xs font-bold text-primary">
                {p.sku || "Без Арт."}
              </span>
              {p.shop_seq_id != null && (
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                  QR ID {p.shop_seq_id}
                </span>
              )}
              <span className="font-medium text-[11px] text-muted-foreground">
                {p.metal || "Металл не указан"}
              </span>
              <span className="text-[11px] text-muted-foreground">·</span>
              <span className="font-mono text-[11px] text-muted-foreground">{formatWeight(p.weight)}</span>
            </div>
            <p className="line-clamp-2 text-xs font-semibold leading-snug text-foreground sm:text-sm mt-0.5">{p.name}</p>
          </div>
        </div>

        {/* Индикатор действия; кликается вся карточка */}
        <span
          className={cn(
            "flex h-7 shrink-0 items-center rounded-lg border px-2 text-xs font-medium transition-all sm:h-8 sm:px-2.5",
            isInCart
              ? "border-primary bg-primary text-primary-foreground shadow-sm group-hover:border-destructive group-hover:bg-destructive group-hover:text-destructive-foreground"
              : "border-primary/40 text-primary group-hover:bg-primary group-hover:text-primary-foreground"
          )}
        >
          {isInCart ? (
            <span className="flex items-center gap-1 font-mono text-[11px] font-semibold">
              <Check className="h-3.5 w-3.5 group-hover:hidden" />
              <X className="hidden h-3.5 w-3.5 group-hover:inline" />
              <span className="group-hover:hidden">В чеке</span>
              <span className="hidden group-hover:inline">Убрать</span>
            </span>
          ) : (
            <span className="flex items-center gap-1 text-[11px]">
              <Plus className="h-3.5 w-3.5" />
              <span>В чек</span>
            </span>
          )}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs border-t border-border/50 pt-2">
        <div className="flex items-baseline gap-1.5">
          <span className="text-[11px] text-muted-foreground">Цена:</span>
          <strong className="font-mono text-sm font-bold text-primary">{formatSom(p.sale_price)}</strong>
          {salePerGram != null && (
            <span className="font-mono text-[10px] text-muted-foreground">
              ({formatSom(salePerGram)}/г)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
          {p.supplier_name && (
            <span className="max-w-[140px] truncate">{p.supplier_name}</span>
          )}
          <span className="shrink-0">{formatDate(p.created_at)}</span>
        </div>
      </div>
  {<div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground bg-muted/30 px-2 py-1 rounded-md">
      {isAdmin && (
          <div>
            Себестоимость: <strong className="font-mono text-foreground">{formatSom(p.purchase_price)}</strong>
            {purchasePerGram != null && <span className="font-mono ml-1">({formatSom(purchasePerGram)}/г)</span>}
          </div>
      )}
                   <div>
          {p.purchase_price_visible != null && (
            <div>
              Цена продажи: <strong className="font-mono text-foreground">{formatSom(p.purchase_price_visible)}</strong>
              {sellerPerGram != null && <span className="font-mono ml-1">({formatSom(sellerPerGram)}/г)</span>}
            </div>
            
          )}</div>
    </div>}
    </div>
  )
}

export function KassaSearch({
  query,
  setQuery,
  debounced,
  results,
  visible,
  setVisible,
  pageSize,
  trackRef,
  onTrackScroll,
  qtyInCart,
  addToCart,
  onToggleCart,
  minQuery,
  isAdmin,
  onImmediateSearch,
}: KassaSearchProps) {
  const isSearching = isSearchReady(query, minQuery)
  const isTooShort = query.trim().length > 0 && query.trim().length < minQuery && !isSearchReady(query, minQuery)
  const [scannedQrIdentity, setScannedQrIdentity] = useState<ProductQrIdentity | null>(null)
  const [scanStatus, setScanStatus] = useState<"pending" | "failed" | null>(null)
  const scanPending = scanStatus !== null

  const handleToggle = onToggleCart || addToCart
  const visibleResults = scanPending && scannedQrIdentity
    ? results.filter(
        (product) =>
          product.sku?.trim().toLocaleUpperCase("ru-RU")
          === scannedQrIdentity.sku.trim().toLocaleUpperCase("ru-RU"),
      )
    : filterProductsByQrIdentity(results, scannedQrIdentity)
  const hasSelectedResults = visibleResults.some((product) => qtyInCart(product.id) > 0)
  const shouldShowResults = isSearching || hasSelectedResults
  const handleQueryChange = (value: string) => {
    setScannedQrIdentity(null)
    setScanStatus(null)
    setQuery(value)
  }
  const handleScan = (sku: string, shopSeqId: number | null, status: ProductSearchScanStatus) => {
    if (status === "rejected") {
      setScannedQrIdentity(null)
      setScanStatus(null)
      return
    }
    onImmediateSearch(sku)
    setScannedQrIdentity(shopSeqId === null ? null : { sku, shopSeqId })
    setScanStatus(status === "pending" || status === "failed" ? status : null)
  }

  return (
    <div className="w-full space-y-3 min-w-0 max-w-full">
      {/* Поисковая панель */}
      <ProductSearch
        value={query}
        onChange={handleQueryChange}
        onScan={handleScan}
        placeholder="Артикул, название, 1,25 г, 12300 с, 11.09.2026..."
        className="w-full"
        inputClassName="h-11 rounded-xl bg-card text-sm shadow-sm"
      />

      {isTooShort && (
        <p className="text-center text-xs text-muted-foreground py-1">
          Введите от <span className="font-semibold text-foreground">{minQuery}</span> символов
        </p>
      )}

      {/* Основной список результатов */}
      <div className="relative w-full">
        {scanPending && (
          <p className="mb-2 text-center text-xs text-muted-foreground" role="status" aria-live="polite">
            {scanStatus === "failed"
              ? "Не удалось проверить ID магазина. Пересканируйте QR."
              : "Товар найден по артикулу, проверяем ID магазина…"}
          </p>
        )}
        {query.trim().length === 0 && !hasSelectedResults && (
          <div className="rounded-xl border border-dashed border-border/60 py-8 text-center bg-card/30">
            <PackageSearch className="mx-auto h-7 w-7 text-muted-foreground/40 mb-1.5" />
            <p className="text-xs text-muted-foreground">Введите артикул или название товара</p>
          </div>
        )}

        {shouldShowResults && (
          !isSearchReady(debounced, minQuery) && !hasSelectedResults ? null : visibleResults.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/80 py-8 text-center bg-card/30">
              <p className="text-xs font-medium text-muted-foreground">
                {scanPending ? "Ищем товар по артикулу…" : "Ничего не найдено"}
              </p>
            </div>
          ) : (
            <div
              ref={trackRef}
              onScroll={onTrackScroll}
              className="flex flex-col gap-2 max-h-[65vh] overflow-y-auto pr-1 scrollbar-thin"
            >
              {visibleResults.slice(0, visible).map((p) => (
                <ProductRow
                  key={p.id}
                  p={p}
                  inCart={qtyInCart(p.id)}
                  isLoss={p.sale_price < p.purchase_price}
                  isAdmin={isAdmin}
                  onToggleCart={handleToggle}
                  isScanPending={scanPending}
                />
              ))}

              {visible < visibleResults.length && (
                <Button
                  variant="ghost"
                  onClick={() => setVisible((v) => Math.min(v + pageSize, visibleResults.length))}
                  className="w-full text-xs text-muted-foreground mt-1"
                >
                  Показать ещё
                </Button>
              )}
            </div>
          )
        )}
      </div>

    </div>
  )
}
