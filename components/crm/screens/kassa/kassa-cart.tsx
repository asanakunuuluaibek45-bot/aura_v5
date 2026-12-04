"use client"

import { useEffect, useRef, useState, useMemo } from "react"
import { Button } from "@/components/shared/ui/button"
import { Input } from "@/components/shared/ui/input"
import { Label } from "@/components/shared/ui/label"
import { Badge } from "@/components/shared/ui/badge"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/shared/ui/dialog"
import { 
  AlertTriangle, 
  RefreshCw, 
  ShoppingCart, 
  Recycle,
  Trash2,
  User,
  Phone,
  Gift,
  CreditCard,
  CalendarDays,
  ChevronDown,
  Receipt,
  X,
} from "lucide-react"
import { PAYMENT_METHODS, type Customer, type Product } from "@/lib/types"
import { normalizeText } from "@/lib/product-search"
import { purityFromMetal } from "@/lib/purity"
import { RECEIPT_TYPES, type ReceiptType } from "@/lib/receipt-type"
import { formatSom, formatWeight } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { ExtendedSaleItem } from "./index"

interface KassaCartProps {
  cart: ExtendedSaleItem[]
  isMobile: boolean
  isCartOpenMobile: boolean
  setIsCartOpenMobile: (open: boolean) => void
  hasLoss: boolean
  hasPriceBelowMinimum: boolean
  lossAmount: number
  lossItems: ExtendedSaleItem[]
  removeItem: (lineId: string) => void
  products: Product[]
  changeItemPrice: (lineId: string, price: number) => void
  changeItemPricePerGram: (lineId: string, val: number) => void
  changeItemWeight: (lineId: string, val: number) => void
  scrapRateOf: (metal: string) => number
  changeItemDiscountSom: (lineId: string, val: number) => void
  changeItemDiscountPercent: (lineId: string, val: number) => void
  customerName: string
  setCustomerName: (name: string) => void
  customerPhone: string
  setCustomerPhone: (phone: string) => void
  customerId: string | null
  setCustomerId: (id: string | null) => void
  customers?: Customer[]
  showBonus: boolean
  bonusUsed: string
  setBonusUsed: (bonus: string) => void
  payment: string
  /** Фискальный / нефискальный чек; null — ещё не выбран. */
  receiptType: ReceiptType | null
  setReceiptType: (value: ReceiptType) => void
  creditDueDate: string
  setCreditDueDate: (value: string) => void
  setPayment: (payment: string | null) => void
  payCash: string
  setPayCash: (v: string) => void
  payElectronic: string
  setPayElectronic: (v: string) => void
  isAdmin: boolean
  subtotal: number
  totalDiscountAmount: number
  overallDiscountPercent: number
  bonusNum: number
  total: number
  bonusEarned: number
  submitting: boolean
  qrValidationPending: boolean
  submit: () => void
  handleReset: () => void
}

function todayDateInput() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Bishkek", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date())
  return ["year", "month", "day"].map((key) => parts.find((part) => part.type === key)?.value ?? "").join("-")
}

function displayDateInput(value: string) {
  if (!value) return "Выберите дату"
  const [year, month, day] = value.split("-")
  return day + "." + month + "." + year
}

export function KassaCart({
  cart,
  isMobile,
  isCartOpenMobile,
  setIsCartOpenMobile,
  hasLoss,
  hasPriceBelowMinimum,
  lossAmount,
  lossItems,
  removeItem,
  products,
  changeItemPrice,
  changeItemPricePerGram,
  changeItemWeight,
  scrapRateOf,
  changeItemDiscountSom,
  changeItemDiscountPercent,
  customerName,
  setCustomerName,
  customerPhone,
  setCustomerPhone,
  customerId,
  setCustomerId,
  customers = [],
  showBonus,
  bonusUsed,
  setBonusUsed,
  payment,
  receiptType,
  setReceiptType,
  creditDueDate,
  setCreditDueDate,
  setPayment,
  payCash,
  setPayCash,
  payElectronic,
  setPayElectronic,
  isAdmin,
  subtotal,
  totalDiscountAmount,
  overallDiscountPercent,
  bonusNum,
  total,
  bonusEarned,
  submitting,
  qrValidationPending,
  submit,
  handleReset,
}: KassaCartProps) {
  const [showSuggestions, setShowSuggestions] = useState(false)
  const autocompleteRef = useRef<HTMLDivElement>(null)
  const [isAdditionalOpen, setIsAdditionalOpen] = useState(false)
  // Блок клиента по умолчанию свёрнут при первом открытии
  const [isCustomerOpen, setIsCustomerOpen] = useState(false)
  const [creditDateDialogOpen, setCreditDateDialogOpen] = useState(false)
  const [creditDateDraft, setCreditDateDraft] = useState(creditDueDate)
  const todayDate = todayDateInput()

  const [totalPriceInputs, setTotalPriceInputs] = useState<Record<string, string>>({})

  // Оптимизация: быстрый словарь для поиска товаров за O(1)
  const productsMap = useMemo(() => {
    return new Map(products.map((p) => [p.id, p]))
  }, [products])

  // Оптимизация: мемоизация фильтрации клиентов
  const filteredCustomers = useMemo(() => {
    const nameQuery = normalizeText(customerName)
    const phoneQuery = normalizeText(customerPhone)
    const hasQuery = nameQuery.length > 0 || phoneQuery.length > 0
    const matches = !hasQuery
      ? (payment === "credit" ? customers : [])
      : customers.filter((c) =>
          (nameQuery.length > 0 && normalizeText(c.name).includes(nameQuery)) ||
          (phoneQuery.length > 0 && normalizeText(c.phone).includes(phoneQuery))
        )
    return matches.slice(0, 8)
  }, [customerName, customerPhone, customers, payment])

  const selectedCustomer = useMemo(
    () => customers.find((customer) => customer.id === customerId) ?? null,
    [customerId, customers],
  )

  const handleSelectCustomer = (c: Customer) => {
    setCustomerId(c.id)
    setCustomerName(c.name ?? "")
    setCustomerPhone(c.phone ?? "")
    setShowSuggestions(false)
  }

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (autocompleteRef.current && !autocompleteRef.current.contains(e.target as Node)) {
        setShowSuggestions(false)
      }
    }
    document.addEventListener("mousedown", handler)
    return () => document.removeEventListener("mousedown", handler)
  }, [])

  const cartCost = cart.reduce((sum, item) => sum + item.cost * item.quantity, 0)
  const expectedProfit = total - cartCost

  const handleTotalPriceChange = (lineId: string, rawValue: string) => {
    setTotalPriceInputs((previous) => ({ ...previous, [lineId]: rawValue }))
    if (!rawValue.trim()) return
    const parsed = Number(rawValue)
    if (Number.isFinite(parsed) && parsed >= 0) changeItemPrice(lineId, parsed)
  }

  const clearTotalPriceInput = (lineId: string) => {
    setTotalPriceInputs((previous) => {
      const next = { ...previous }
      delete next[lineId]
      return next
    })
  }

  const cartPanel = (
    <div className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-xl">
      <div 
        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-border/80 bg-muted/20 px-4 py-3.5"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="p-1.5 rounded-lg bg-primary/10 text-primary">
            <ShoppingCart className="h-4 w-4" />
          </div>
          <h2 className="truncate text-sm font-semibold">Чек</h2>
          {cart.length > 0 && (
            <Badge variant="secondary" className="px-2 py-0.5 text-xs font-mono font-bold bg-primary/15 text-primary border-primary/20">
              {cart.length}
            </Badge>
          )}
        </div>
        
        <div className="flex shrink-0 items-center gap-1.5">
          {cart.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleReset}
              className="h-8 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10"
              title="Сбросить чек и данные"
            >
              <RefreshCw className="h-3 w-3" />
              Сбросить
            </Button>
          )}
          {isMobile && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setIsCartOpenMobile(false)}
              className="h-11 w-11 shrink-0 rounded-xl border border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive hover:text-destructive-foreground"
              aria-label="Закрыть чек"
            >
              <X className="h-6 w-6" />
            </Button>
          )}
        </div>
      </div>

      <div className="flex min-h-0 flex-col">
        {isAdmin && hasLoss && (
          <div className="mx-4 mt-3 flex items-start gap-2 rounded-xl border border-warning bg-warning/10 p-3 text-xs font-semibold text-warning-foreground">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <span>⚠️ Товар продаётся в убыток! Убыток: −{formatSom(lossAmount)}</span>
              <span className="mt-0.5 block text-[10px] font-normal opacity-90">{lossItems.map((i) => i.id).join(", ")}</span>
            </div>
          </div>
        )}

        <div className="px-4 py-2">
          {cart.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground flex flex-col items-center justify-center gap-2">
              <ShoppingCart className="h-8 w-8 stroke-1 text-muted-foreground/30" />
              <p>Добавьте товары из поиска в чек</p>
            </div>
          ) : (
            cart.map((i) => {
              const isScrap = i.kind === "scrap"
              const discountVal = i.discountSom ?? ((i.price * (i.discountPercent || 0)) / 100)
              const effectiveUnitPrice = Math.max(0, i.price - discountVal)
              const itemLoss = !isScrap && effectiveUnitPrice < i.cost
              const minimumPrice = !isAdmin && !isScrap ? Number(i.min_price ?? 0) : 0
              const priceBelowMinimum = !isAdmin && !isScrap && effectiveUnitPrice < minimumPrice
              
              const product = productsMap.get(i.product_id!)  
              const minimumSellerPrice = !isScrap ? product?.purchase_price_visible : null
              const belowMinimumSellerPrice =
                minimumSellerPrice != null && effectiveUnitPrice < minimumSellerPrice
              const itemMeta = [
                purityFromMetal(product?.metal),
                product?.sku,
              ].filter((value): value is string => Boolean(value)).join(" · ")
              const costPerGram = i.weight > 0 ? i.cost / i.weight : null
              
              const marketRate = isScrap ? scrapRateOf(i.metal ?? "") : 0
              const offMarket = isScrap && marketRate > 0 && Math.abs((i.price_per_gram ?? 0) - marketRate) / marketRate > 0.15

              return (
                <div
                  key={i.lineId}
                  className={cn(
                    "my-2 flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-sm",
                    isAdmin && itemLoss
                      ? "border-warning bg-warning/10 text-warning-foreground"
                      : belowMinimumSellerPrice
                        ? "border-destructive"
                        : "border-border",
                  )}
                >
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-foreground">
                        {isScrap && <Recycle className="mr-1 inline h-3 w-3 text-primary" />}
                        <span className="min-w-0 truncate">{i.name}</span>
                        {itemMeta && (
                          <span className="shrink-0">
                            {itemMeta}
                          </span>
                        )}
                      </div>
                      {belowMinimumSellerPrice && minimumSellerPrice != null && !(isScrap || i.weight > 0) && (
                        <div className="mt-1 text-xs font-medium text-destructive">
                          Цена: {formatSom(effectiveUnitPrice)} · Мин. цена: {formatSom(minimumSellerPrice)}
                        </div>
                      )}
                      {isAdmin && (
                        <div className="mt-1">
                          <div className="flex flex-wrap items-baseline gap-x-1.5 font-mono text-sm font-semibold">
                            <span className="font-sans font-medium text-muted-foreground">
                              Себестоимость:
                            </span>
                            {formatSom(i.cost)}
                          </div>
                          {costPerGram !== null && (
                            <div className="font-mono text-xs text-muted-foreground">
                              ({formatSom(costPerGram)}/г)
                            </div>
                          )}
                        </div>
                      )}
                      {isAdmin && itemLoss && (
                        <div className="mt-0.5 font-mono text-[10px] font-semibold text-warning-foreground">
                          убыток −{formatSom(i.cost - effectiveUnitPrice)}
                        </div>
                      )}
                      {!isAdmin && !isScrap && (
                        <div className={cn(
                          "mt-1 text-xs font-medium",
                          priceBelowMinimum ? "text-destructive" : "text-muted-foreground",
                        )}>
                          Минимальная цена: {formatSom(minimumPrice)}
                          {priceBelowMinimum && " · цена ниже минимума"}
                        </div>
                      )}
                    </div>
                    
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 shrink-0 self-start rounded-lg text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => removeItem(i.lineId)}
                      aria-label={`Удалить ${i.name} из чека`}
                    >
                      <Trash2 className="h-5 w-5" />
                    </Button>
                  </div>

                  {(isScrap || i.weight > 0) && (
                    <div className="grid grid-cols-[minmax(0,1fr)_7rem_auto] items-center gap-x-2 gap-y-2 rounded-lg border border-border/30 bg-muted/30 p-1.5 text-[10px]">
                      <span className="font-medium text-muted-foreground">
                        Цена продажи:
                      </span>
                      <Input
                        type="number"
                        min={minimumPrice}
                        step={1}
                        inputMode="numeric"
                        aria-label={`Цена продажи ${i.name}`}
                        value={totalPriceInputs[i.lineId] ?? String(i.price)}
                        onChange={(event) => handleTotalPriceChange(i.lineId, event.target.value)}
                        onBlur={() => clearTotalPriceInput(i.lineId)}
                        className={cn(
                          "h-11 w-full bg-background px-2 text-center font-mono text-base font-semibold text-foreground",
                          belowMinimumSellerPrice && "border-destructive text-destructive",
                        )}
                      />
                      {belowMinimumSellerPrice && minimumSellerPrice != null && (
                        <span className="col-span-full text-xs font-medium text-destructive">
                          Мин. цена: {formatSom(minimumSellerPrice)}
                        </span>
                      )}
                      <span className="text-[10px] font-medium text-muted-foreground">с</span>
                      <div className="flex min-w-0 items-center gap-1">
                        <Input
                          type="number"
                          min={i.weight > 0 ? minimumPrice / i.weight : 0}
                          step="0.01"
                          inputMode="decimal"
                          placeholder="0"
                          value={i.weight || ""}
                          disabled={!isScrap}
                          onChange={(e) => changeItemWeight(i.lineId, parseFloat(e.target.value) || 0)}
                          className="h-8 w-16 bg-background px-1 text-center font-mono text-sm"
                          title={isScrap ? "Вес лома" : "Вес изделия берётся из карточки"}
                        />
                        <span className="shrink-0 text-[10px] text-muted-foreground">г</span>
                        <span className="text-muted-foreground">×</span>
                      </div>
                      <Input
                        type="number"
                        min={0}
                        inputMode="decimal"
                        placeholder="0"
                        value={i.price_per_gram || ""}
                        onChange={(e) => changeItemPricePerGram(i.lineId, parseFloat(e.target.value) || 0)}
                        className={cn(
                          "h-11 w-full bg-background px-2 text-center font-mono text-base",
                          offMarket && "border-destructive text-destructive",
                        )}
                      />
                      <span className="shrink-0 text-[10px] text-muted-foreground">с/г</span>
                      {isScrap && marketRate > 0 && (
                        <span className="col-span-full text-[9px] text-muted-foreground">
                          курс магазина {formatSom(marketRate)}/г
                          {offMarket ? " — цена сильно отличается" : ""}
                        </span>
                      )}
                    </div>
                  )}

                </div>
              )
            })
          )}
        </div>

        <div className="space-y-3 border-t border-border/80 bg-muted/20 p-4">
          <div className="overflow-hidden rounded-xl border border-border/60 bg-background/70 shadow-sm">
            <button
              type="button"
              onClick={() => setIsAdditionalOpen((previous) => !previous)}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/50"
              aria-expanded={isAdditionalOpen}
              aria-label={isAdditionalOpen ? "Свернуть дополнительные настройки" : "Развернуть дополнительные настройки"}
            >
              <span className="text-sm font-semibold text-foreground">Дополнительно</span>
              <ChevronDown
                className={cn(
                  "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200",
                  isAdditionalOpen && "rotate-180 text-primary",
                )}
              />
            </button>
            {isAdditionalOpen && (
              <div className="space-y-3 border-t border-border/40 p-2.5">
          {/* Сворачиваемый блок клиента (по умолчанию закрыт) */}
          <div className="overflow-hidden rounded-xl border border-border/60 bg-background/70 shadow-sm transition-all">
            <button
              type="button"
              onClick={() => setIsCustomerOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/50"
              aria-expanded={isCustomerOpen}
              aria-label={isCustomerOpen ? "Свернуть блок клиента" : "Развернуть блок клиента"}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <User className="h-3 w-3" />
                </span>
                <span className="text-xs font-semibold text-foreground">Клиент</span>
                {customerName.trim() || customerPhone.trim() ? (
                  <span className="max-w-[150px] truncate rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                    {customerId ? "Выбран: " : "Поиск: "}{customerName.trim() || customerPhone.trim()}
                  </span>
                ) : (
                  <span className="text-[10px] text-muted-foreground">(не указан)</span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                <span className="hidden sm:inline">{isCustomerOpen ? "Скрыть" : "Выбрать"}</span>
                <ChevronDown
                  className={cn(
                    "h-4 w-4 transition-transform duration-200",
                    isCustomerOpen && "rotate-180 text-primary"
                  )}
                />
              </div>
            </button>

            {isCustomerOpen && (
              <div className="space-y-2 border-t border-border/40 p-2.5 pt-2">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="relative" ref={autocompleteRef}>
                    <User className="absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      placeholder="Имя клиента"
                      value={customerName}
                      onChange={(e) => { setCustomerId(null); setCustomerName(e.target.value); setShowSuggestions(true) }}
                      onFocus={() => setShowSuggestions(true)}
                      className="h-11 bg-background pl-9 text-sm sm:h-9 sm:text-xs"
                      autoComplete="off"
                    />
                    {showSuggestions && (
                      <div className="mt-1 max-h-48 overflow-y-auto rounded-xl border border-border bg-card shadow-lg">
                        {filteredCustomers.length > 0 ? filteredCustomers.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onMouseDown={(e) => { e.preventDefault(); handleSelectCustomer(c) }}
                            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-muted/60 transition-colors border-b border-border/40 last:border-0"
                          >
                            <div className="min-w-0">
                              <span className="text-xs font-medium block truncate">{c.name ?? "—"}</span>
                              {c.phone && <span className="text-[10px] text-muted-foreground font-mono">{c.phone}</span>}
                            </div>
                            {(c.purchase_count ?? 0) > 0 && (
                              <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                                {c.purchase_count} поку{(c.purchase_count ?? 0) === 1 ? "пка" : (c.purchase_count ?? 0) <= 4 ? "пки" : "пок"}
                              </span>
                            )}
                          </button>
                        )) : (
                          <div role="status" aria-live="polite" className="border-t border-border/40 bg-muted/30 px-3 py-2 text-xs leading-5 text-muted-foreground">
                            {customerName.trim() || customerPhone.trim()
                              ? "Клиент не найден. Проверьте имя или телефон."
                              : customers.length > 0
                                ? "Введите имя или телефон для поиска."
                                : "Клиентов пока нет — добавьте клиента в разделе «Клиенты»."}
                          </div>
                        )}
                      </div>
                    )}
                    {selectedCustomer && !showSuggestions && (selectedCustomer.purchase_count ?? 0) > 0 && (
                      <div className="mt-1 flex items-center gap-1.5 rounded-lg border border-primary/20 bg-primary/5 px-2.5 py-1.5">
                        <span className="text-[10px] font-medium text-primary">
                          {selectedCustomer.purchase_count} покупок в истории
                        </span>
                        {(selectedCustomer.is_blacklisted) && (
                          <span className="ml-auto rounded-full bg-destructive/10 px-1.5 py-0.5 text-[9px] font-bold text-destructive">ЧС</span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="relative">
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input 
                      placeholder="Телефон" 
                      value={customerPhone} 
                      onChange={(e) => { setCustomerId(null); setCustomerPhone(e.target.value); setShowSuggestions(true) }}
                      onFocus={() => setShowSuggestions(true)}
                      className="h-11 bg-background pl-9 text-sm sm:h-9 sm:text-xs"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className={cn("grid gap-2", showBonus ? "grid-cols-2" : "grid-cols-1")}>
            {showBonus && (
              <div className="grid gap-1">
                <Label className="text-[10px] text-muted-foreground flex items-center gap-1">
                  <Gift className="h-3 w-3 text-primary" /> Бонусами (с)
                </Label>
                <Input type="number" min={0} value={bonusUsed} onChange={(e) => setBonusUsed(e.target.value)} className="h-8 text-xs font-mono bg-background" />
              </div>
            )}
            
          </div>

          {cart.length > 0 && (
            <div className="space-y-2">
              <Label className="text-[10px] font-medium text-muted-foreground">Скидка</Label>
              {cart.map((item) => (
              <div key={item.lineId} className="space-y-2 rounded-lg border border-border/50 bg-background/80 p-2">
                  {hasPriceBelowMinimum && !isAdmin && item.kind !== "scrap" && (
                    <span className="sr-only">Проверьте минимальную цену для этой позиции</span>
                  )}
                  <span className="block truncate text-xs font-medium">{item.name}</span>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="grid gap-1 text-[10px] text-muted-foreground">
                      <span>Сом</span>
                      <Input
                        type="number"
                        min={0}
                          max={isAdmin || item.kind === "scrap" ? item.price : Math.max(0, item.price - Number(item.min_price ?? 0))}
                        aria-label={`Скидка для ${item.name}, сом`}
                        value={item.discountSom || ""}
                        onChange={(event) => {
                          const value = Math.max(0, Math.round(parseFloat(event.target.value) || 0))
                          changeItemDiscountSom(item.lineId, value)
                        }}
                        className="h-8 bg-background text-xs font-mono"
                      />
                    </label>
                    <label className="grid gap-1 text-[10px] text-muted-foreground">
                      <span>Процент</span>
                      <Input
                        type="number"
                        min={0}
                          max={isAdmin || item.kind === "scrap" || item.price <= 0
                            ? 100
                            : Math.max(0, ((item.price - Number(item.min_price ?? 0)) / item.price) * 100)}
                        step="0.1"
                        aria-label={`Скидка для ${item.name}, процентов`}
                        value={item.discountPercent ? Math.round(item.discountPercent * 100) / 100 : ""}
                        onChange={(event) => {
                          const value = Math.min(100, Math.max(0, parseFloat(event.target.value) || 0))
                          changeItemDiscountPercent(item.lineId, value)
                        }}
                        className="h-8 bg-background text-xs font-mono"
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <Label className="flex items-center gap-1 text-[10px] text-muted-foreground">
              <Receipt className="h-3 w-3" /> Тип чека
            </Label>
            <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Тип чека">
              {RECEIPT_TYPES.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  role="radio"
                  aria-checked={receiptType === r.value}
                  onClick={() => setReceiptType(r.value)}
                  className={cn(
                    "rounded-lg border px-2 py-2 text-[11px] font-medium transition-colors",
                    receiptType === r.value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  {r.label}
                </button>
              ))}
            </div>
            {!receiptType && cart.length > 0 && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                Выберите тип чека перед оформлением продажи.
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label className="flex items-center gap-1 text-[10px] text-muted-foreground">
              <CreditCard className="h-3 w-3" /> Способ оплаты
            </Label>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {PAYMENT_METHODS.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => {
                    setPayment(m.value)
                    if (m.value === "credit") {
                      setIsCustomerOpen(true)
                      if (!customerId) setShowSuggestions(true)
                    }
                  }}
                  className={cn(
                    "rounded-lg border px-2 py-2 text-[11px] font-medium transition-colors",
                    payment === m.value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {payment === "credit" && (
              <div className="space-y-2">
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                  Сумма будет записана как долг, а не в кассу. Выберите зарегистрированного клиента; для оформления нужен интернет.
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="credit-due-date" className="text-xs font-medium">Срок возврата денег</Label>
                  <Button
                    id="credit-due-date"
                    type="button"
                    variant="outline"
                    className="h-11 w-full min-w-0 justify-between bg-background text-sm"
                    onClick={() => {
                      setCreditDateDraft(creditDueDate)
                      setCreditDateDialogOpen(true)
                    }}
                  >
                    <span className="flex items-center gap-2"><CalendarDays className="h-4 w-4" />{displayDateInput(creditDueDate)}</span>
                    <span className="text-xs text-muted-foreground">Изменить</span>
                  </Button>
                </div>
              </div>
            )}

            {payment === "mixed" && (
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-border/50 bg-background/80 p-2">
                <div className="grid gap-1">
                  <Label className="text-[10px] text-muted-foreground">Наличными (с)</Label>
                  <Input
                    type="number"
                    min={0}
                    value={payCash}
                    onChange={(e) => setPayCash(e.target.value)}
                    className="h-8 bg-background text-xs font-mono"
                  />
                </div>
                <div className="grid gap-1">
                  <Label className="text-[10px] text-muted-foreground">Переводом / картой (с)</Label>
                  <Input
                    type="number"
                    min={0}
                    value={payElectronic}
                    onChange={(e) => setPayElectronic(e.target.value)}
                    className="h-8 bg-background text-xs font-mono"
                  />
                </div>
                <div
                  className={cn(
                    "col-span-2 text-[10px]",
                    Math.abs((Number(payCash) || 0) + (Number(payElectronic) || 0) - total) > 1
                      ? "text-destructive"
                      : "text-muted-foreground",
                  )}
                >
                  Внесено: {formatSom((Number(payCash) || 0) + (Number(payElectronic) || 0))} из {formatSom(total)}
                </div>
              </div>
            )}
          </div>
              </div>
            )}
          </div>

          <div className="space-y-2 rounded-xl bg-background/80 border border-border/50 p-3 text-sm shadow-inner">
            <div className="flex justify-between text-muted-foreground">
              <span>Подытог</span>
              <span className="font-mono">{formatSom(subtotal)}</span>
            </div>
            {totalDiscountAmount > 0 && (
              <div className="flex justify-between text-destructive font-medium">
                <span>Скидка ({overallDiscountPercent.toFixed(1)}%)</span>
                <span className="font-mono">−{formatSom(totalDiscountAmount)}</span>
              </div>
            )}
            {bonusNum > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <span>Бонусами</span>
                <span className="font-mono">−{formatSom(bonusNum)}</span>
              </div>
            )}
            {isAdmin && cart.length > 0 && (
              <>
                <div className="flex justify-between gap-3 border-t border-border/60 pt-2 text-muted-foreground">
                  <span>Себестоимость</span>
                  <span className="font-mono font-semibold text-foreground">{formatSom(cartCost)}</span>
                </div>
                <div
                  className={cn(
                    "flex justify-between gap-3 font-semibold",
                    expectedProfit >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-destructive",
                  )}
                >
                  <span>Прибыль после скидок</span>
                  <span className="font-mono">{formatSom(expectedProfit)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between pt-2 text-sm font-bold border-t border-border/60">
              <span>Итого</span>
              <span className="font-mono text-primary text-base">{formatSom(total)}</span>
            </div>
            {showBonus && total > 0 && (
              <div className="flex items-center justify-between pt-1 text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                <span>Начислится бонусов</span>
                <span className="font-mono font-bold">+{bonusEarned}</span>
              </div>
            )}
            {qrValidationPending && (
              <div
                className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200"
                role="status"
                aria-live="polite"
              >
                Товар можно добавить в чек, но продажа станет доступна после проверки QR-кода.
              </div>
            )}
            {hasPriceBelowMinimum && !isAdmin && (
              <div
                className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] font-medium text-destructive"
                role="alert"
              >
                Цена одной или нескольких позиций ниже минимальной. Касса не позволит оформить чек.
              </div>
            )}
          </div>

          <Button 
            className="w-full text-xs font-bold shadow-md h-10 transition-transform active:scale-[0.99]" 
            size="default" 
            disabled={cart.length === 0 || submitting || qrValidationPending || hasPriceBelowMinimum}
            onClick={submit}
          >
            {submitting ? "Продаём..." : qrValidationPending ? "Проверяем QR…" : `Продать · ${formatSom(total)}`}
          </Button>
        </div>
      </div>
    </div>
  )

  // Keep the native date picker outside the scrollable receipt sheet so it cannot be clipped.
  const creditDateDialog = (
    <Dialog open={creditDateDialogOpen} onOpenChange={setCreditDateDialogOpen}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-sm overflow-visible">
        <DialogTitle>Срок возврата денег</DialogTitle>
        <DialogDescription>Выберите дату, до которой клиент должен погасить долг.</DialogDescription>
        <div className="space-y-4">
          <Label htmlFor="credit-due-date-input">Дата возврата</Label>
          <Input
            id="credit-due-date-input"
            type="date"
            min={todayDate}
            value={creditDateDraft}
            onChange={(event) => setCreditDateDraft(event.target.value)}
            className="h-12 w-full min-w-0 bg-background text-base [color-scheme:light] dark:[color-scheme:dark]"
          />
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="flex-1" onClick={() => setCreditDateDialogOpen(false)}>Отмена</Button>
            <Button
              type="button"
              className="flex-1"
              disabled={!creditDateDraft || creditDateDraft < todayDate}
              onClick={() => { setCreditDueDate(creditDateDraft); setCreditDateDialogOpen(false) }}
            >Готово</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )

  if (!isMobile) return <>{cartPanel}{creditDateDialog}</>

  return (
    <>
      <Button
        type="button"
        onClick={() => setIsCartOpenMobile(true)}
        className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-40 h-16 max-w-[calc(100vw-2rem)] gap-3 rounded-2xl px-4 shadow-xl"
        aria-label={`Открыть чек: ${cart.length} товаров, итог ${formatSom(total)}`}
      >
        <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary-foreground/15">
          <ShoppingCart className="h-6 w-6" />
          {cart.length > 0 && (
            <span className="absolute -right-1.5 -top-1.5 grid h-6 min-w-6 place-items-center rounded-full border-2 border-primary bg-primary-foreground px-1 font-mono text-xs font-bold text-primary">
              {cart.length}
            </span>
          )}
        </span>
        <span className="min-w-0 text-left">
          <span className="block text-xs font-medium opacity-80">Чек · {cart.length} шт.</span>
          <span className="block truncate font-mono text-base font-bold">{formatSom(total)}</span>
        </span>
      </Button>

      <Dialog open={isCartOpenMobile} onOpenChange={setIsCartOpenMobile}>
        <DialogContent
          className="top-auto bottom-0 left-0 max-h-[calc(100dvh-0.5rem)] w-full max-w-none translate-x-0 translate-y-0 overflow-y-auto rounded-b-none rounded-t-2xl p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:left-1/2 sm:top-1/2 sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
          showCloseButton={false}
        >
          <DialogTitle className="sr-only">Чек</DialogTitle>
          <DialogDescription className="sr-only">Товары, скидки, оплата и итоговая сумма продажи</DialogDescription>
          {cartPanel}
          {creditDateDialog}
        </DialogContent>
      </Dialog>
    </>
  )
}