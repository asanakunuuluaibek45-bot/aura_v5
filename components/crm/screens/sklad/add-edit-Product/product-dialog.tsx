"use client"

import { useOnline, useShopFrozen } from "@/hooks/use-online"
import { useEffect, useState, useTransition } from "react"
import type { Product } from "@/lib/types"
import { createProduct, updateProduct, type ProductInput } from "@/app/actions/products"
import { takeProductOnConsignment } from "@/app/actions/suppliers"
import { clearDraft, pushNameHistory } from "@/lib/name-history"
import { EMPTY_FORM, useProductForm } from "@/hooks/useProductForm"

import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/shared/ui/dialog"
import { Button } from "@/components/shared/ui/button"
import { Input } from "@/components/shared/ui/input"
import { Label } from "@/components/shared/ui/label"
import { ProductImages } from "@/components/crm/screens/sklad/add-edit-Product/product-images"
import { ProductGeneralInfo } from "@/components/crm/screens/sklad/add-edit-Product/product-general-info"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import { useRouter } from "next/navigation"
import { InlineLoader } from "@/components/shared/ui/page-loader"
import { CheckCircle2, ChevronDown, ChevronUp } from "lucide-react"
import { formatSom } from "@/lib/format"
import { LABEL_PRICE_MULTIPLIERS, validateProductPrices } from "@/lib/product-prices"

export function ProductDialog({
  open,
  onOpenChange,
  product,
  canSeePurchasePrice,
  onPrintLabel,
  onProductSaved,
  allowOffline = true,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  product: Product | null
  canSeePurchasePrice: boolean
  allowOffline?: boolean
  onProductSaved?: (savedProduct: Product, isNew: boolean) => void
  /** Переиспользует печать этикеток из списка товаров (см. SkladScreen). */
  onPrintLabel?: (product: Product) => void | Promise<void>
}) {
  const online = useOnline()
  const shopFrozen = useShopFrozen()
  const router = useRouter()
  const [, startTransition] = useTransition()
  const [saving, setSaving] = useState(false)
  const [consignmentChecked, setConsignmentChecked] = useState(
    Boolean(product?.consignment_operation_id),
  )

  // Единственное состояние для общего блока (по умолчанию false — закрыт)
  const [extraSectionOpen, setExtraSectionOpen] = useState(false)

  const {
    form,
    setForm,
    setField,
    metalCondition,
    metalBase,
    setMetalCondition,
    setMetalBase,
    nameHistory,
    setNameHistory,
    skuLoading,
    skuError,
    skuAuto,
    marginPercent,
    changeWeight,
    changeGramSale,
    changeSalePrice,
    changeGramPurchase,
    changePurchasePrice,
    changeGramPurchaseVisible,
    changePurchasePriceVisible,
    labelMultiplier,
    linkLabelPrice,
    requestArticle,
  } = useProductForm(open, product)
  const [labelPercent, setLabelPercent] = useState("")
  const labelPercentActive = labelMultiplier !== null
    && !LABEL_PRICE_MULTIPLIERS.some((m) => m === labelMultiplier)

  // Ошибки цен показываем только после попытки сохранить, затем они гаснут по мере ввода.
  const [showPriceErrors, setShowPriceErrors] = useState(false)
  const priceErrors = validateProductPrices(form, canSeePurchasePrice)
  // Same rule as the database guard (migration 036): with a per-gram price the
  // weight sets the sale price and the seller's price floor.
  const weightLocked = !canSeePurchasePrice && Boolean(product) &&
    (Number(product?.price_per_gram_purchase_visible ?? 0) > 0 || Number(product?.price_per_gram_purchase ?? 0) > 0)

  useEffect(() => {
    if (open) {
      setConsignmentChecked(Boolean(product?.consignment_operation_id))
      setShowPriceErrors(false)
      setLabelPercent("")
    }
  }, [open, product])

  const submit = async (printAfterSave = false) => {
    if (shopFrozen) {
      toast.error("Из-за неоплаты добавление и изменение товаров отключены")
      return
    }
    if (!navigator.onLine || saving) {
      toast.error("Для изменения товаров требуется интернет")
      return
    }
    if (!form.name.trim()) {
      toast.error("Укажите название")
      return
    }
    if (priceErrors.purchase_price || priceErrors.purchase_price_visible) {
      setShowPriceErrors(true)
      toast.error("Заполните обязательные цены: оптовую и цену продажи")
      return
    }
    if (consignmentChecked) {
      if (!(form.purchase_price > 0)) {
        toast.error("Укажите оптовую цену — долг поставщику считается от неё")
        return
      }
    }
    setSaving(true)
    try {
      // purity — только UI-состояние: в БД колонки нет, проба живёт внутри metal.
      const { purity: _purity, ...formData } = form
      const payload: ProductInput = {
        ...formData,
        name: form.name.trim(),
        metal_color: form.metal_color || null,
        purchase_price_visible: form.purchase_price_visible || null,
        price_per_gram_sale: form.price_per_gram_sale || null,
        price_per_gram_purchase: form.price_per_gram_purchase || null,
        price_per_gram_purchase_visible: form.price_per_gram_purchase_visible || null,
        stones: form.stones.trim() || null,
        description: form.description.trim() || null,
        image_url: form.images[0] ?? null,
        supplier_name: form.supplier_name.trim() || null,
        supplier_phone: form.supplier_phone.trim() || null,
      }

      // 1) Сначала сохраняем в БД и получаем реальную строку товара
      //    (с id / sku / shop_id / shop_seq_id) — именно она нужна для QR-кода.
      let saved: Product
      if (!navigator.onLine) throw new Error("Для изменения товаров требуется интернет")
      if (product) {
        saved = await updateProduct(product.id, payload)
        toast.success("Товар обновлён")
      } else {
        saved = await createProduct(payload)
        clearDraft()
        toast.success("Товар добавлен")
      }

      setNameHistory(pushNameHistory(form.name))
      onProductSaved?.(saved, !product)

      // Отметка «Взято на реализацию» фиксируется только общей кнопкой «Сохранить».
      // Для уже отмеченного товара повторно создавать операцию нельзя.
      if (consignmentChecked && !product?.consignment_operation_id) {
        try {
          await takeProductOnConsignment(saved.id)
          toast.success(
            `Взято на реализацию: долг поставщику ${formatSom(saved.purchase_price)}`
          )
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Товар сохранён, но взять на реализацию не удалось")
        }
      }
      startTransition(() => router.refresh())

      if (printAfterSave && !product) {
        skuAuto.current = true
        setForm(EMPTY_FORM)
        linkLabelPrice(1)
        setLabelPercent("")
        setConsignmentChecked(false)
        setExtraSectionOpen(false)
      } else {
        onOpenChange(false)
      }
      if (printAfterSave && onPrintLabel) {
        void Promise.resolve(onPrintLabel(saved)).catch((printError) => {
          toast.error(printError instanceof Error ? printError.message : "Не удалось начать печать")
        })
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось сохранить")
    } finally {
      setSaving(false)
    }
  }

  const cancel = () => {
    if (!product) clearDraft()
    onOpenChange(false)
  }

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{product ? "Редактировать товар" : "Новый товар"}</DialogTitle>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          <ProductGeneralInfo
            form={form}
            setField={setField}
            nameHistory={nameHistory}
            setNameHistory={setNameHistory}
            metalCondition={metalCondition}
            metalBase={metalBase}
            setMetalCondition={setMetalCondition}
            setMetalBase={setMetalBase}
            skuLoading={skuLoading}
            skuError={skuError}
            skuAutoRef={skuAuto}
            onRefreshArticle={() => void requestArticle(form.category, form.metal, form.metal_color, true)}
          />

          {/* Вес и размер: одна строка — одна физическая единица. */}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="p-weight">Вес (г)</Label>
              <Input
                id="p-weight"
                type="number"
                min={0}
                step="0.01"
                value={form.weight || ""}
                disabled={weightLocked}
                aria-describedby={weightLocked ? "p-weight-locked" : undefined}
                onChange={(e) => changeWeight(Number(e.target.value))}
              />
              {weightLocked && (
                <p id="p-weight-locked" className="text-xs text-muted-foreground">
                  Цена считается от веса — вес меняет администратор
                </p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="p-size">Размер</Label>
              <Input
                id="p-size"
                type="number"
                inputMode="decimal"
                min={0}
                step="0.1"
                value={form.size}
                onChange={(e) => setField("size", e.target.value)}
              />
            </div>
          </div>

          {/* Закупка */}
          {canSeePurchasePrice && (
            <div className="grid gap-3 rounded-xl border border-border bg-muted/30 p-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-medium">Оптовая цена</div>
                {form.sale_price > 0 && (
                  <span className={cn("font-mono text-xs", marginPercent < 0 ? "text-destructive" : "text-muted-foreground")}>
                    маржа {marginPercent}%
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="p-gram-buy">За грамм (с)</Label>
                  <Input
                    id="p-gram-buy"
                    type="number"
                    min={0}
                    step="0.01"
                    aria-invalid={showPriceErrors && Boolean(priceErrors.purchase_price)}
                    value={form.price_per_gram_purchase || ""}
                    onChange={(e) => changeGramPurchase(Number(e.target.value))}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="p-buy">Итого (с)</Label>
                  <Input
                    id="p-buy"
                    type="number"
                    min={0}
                    aria-invalid={showPriceErrors && Boolean(priceErrors.purchase_price)}
                    value={form.purchase_price || ""}
                    onChange={(e) => changePurchasePrice(Number(e.target.value))}
                  />
                </div>
              </div>
              {showPriceErrors && priceErrors.purchase_price && (
                <p className="text-xs text-destructive">{priceErrors.purchase_price}</p>
              )}

              {/* Цена продажи: поле purchase_price_visible (имя колонки историческое) */}
              <div className="grid gap-3">
                <div className="text-sm font-medium">Цена продажи</div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-2">
                    <Label htmlFor="p-gram-buy-vis">За грамм (с)</Label>
                    <Input
                      id="p-gram-buy-vis"
                      type="number"
                      min={0}
                      step="0.01"
                      aria-invalid={showPriceErrors && Boolean(priceErrors.purchase_price_visible)}
                      value={form.price_per_gram_purchase_visible || ""}
                      onChange={(e) => changeGramPurchaseVisible(Number(e.target.value))}
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="p-buy-vis">Итого (с)</Label>
                    <Input
                      id="p-buy-vis"
                      type="number"
                      min={0}
                      aria-invalid={showPriceErrors && Boolean(priceErrors.purchase_price_visible)}
                      value={form.purchase_price_visible || ""}
                      onChange={(e) => changePurchasePriceVisible(Number(e.target.value))}
                    />
                  </div>
                </div>
                {showPriceErrors && priceErrors.purchase_price_visible && (
                  <p className="text-xs text-destructive">{priceErrors.purchase_price_visible}</p>
                )}
                <p className="text-[11px] text-muted-foreground">
                  Продавец видит эту цену при продаже. Оптовая (закупочная) цена доступна только администратору.
                </p>
              </div>
            </div>
          )}
          
          {/* Цена на этикетку */}
          <div className="grid gap-3 rounded-xl border border-border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-medium">Цена на этикетку</div>
              {/* Быстрый расчёт от цены продажи; ручной ввод ниже отвязывает этикетку. */}
              {canSeePurchasePrice && (
                <div className="flex items-center gap-1" role="group" aria-label="Цена на этикетку от цены продажи">
                  {LABEL_PRICE_MULTIPLIERS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setLabelPercent("")
                        linkLabelPrice(m)
                      }}
                      aria-pressed={labelMultiplier === m}
                      className={cn(
                        "h-7 rounded-md border px-2 font-mono text-xs transition-colors",
                        labelMultiplier === m
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-background text-muted-foreground hover:text-foreground",
                      )}
                    >
                      ×{m}
                    </button>
                  ))}
                  <label
                    className={cn(
                      "flex h-7 items-center rounded-md border pl-1.5 pr-1 font-mono text-xs",
                      labelPercentActive
                        ? "border-primary text-foreground"
                        : "border-border bg-background text-muted-foreground",
                    )}
                  >
                    +
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      placeholder="0"
                      aria-label="Наценка к цене продажи, %"
                      value={labelPercent}
                      onChange={(e) => {
                        setLabelPercent(e.target.value)
                        const percent = Number(e.target.value)
                        if (Number.isFinite(percent) && percent >= 0 && e.target.value !== "") {
                          linkLabelPrice(1 + percent / 100)
                        }
                      }}
                      className="w-9 bg-transparent text-right outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    %
                  </label>
                </div>
              )}
            </div>
            <p className="-mt-2 text-[11px] text-muted-foreground">
              {canSeePurchasePrice && labelMultiplier !== null
                ? "Считается от цены продажи. Введите вручную, чтобы задать свою; можно оставить 0."
                : "Необязательно: печатается на бирке, можно оставить пустой."}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="p-gram-sale">За грамм (с)</Label>
                <Input
                  id="p-gram-sale"
                  type="number"
                  min={0}
                  step="0.01"
                  value={form.price_per_gram_sale || ""}
                  onChange={(e) => changeGramSale(Number(e.target.value))}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="p-sell">Итого (с)</Label>
                <Input
                  id="p-sell"
                  type="number"
                  min={0}
                  value={form.sale_price || ""}
                  onChange={(e) => changeSalePrice(Number(e.target.value))}
                />
              </div>
            </div>
            {consignmentChecked && !form.supplier_name.trim() && (
              <p className="text-[11px] text-muted-foreground">
                Если поставщик не указан, при сохранении им будет назначен пользователь, который оформил операцию.
              </p>
            )}
          </div>

          {/* Единый сворачиваемый блок (Дефолтно закрыт) */}
          <div className="rounded-xl border border-border bg-muted/20 overflow-hidden">
            <button
              type="button"
              onClick={() => setExtraSectionOpen(!extraSectionOpen)}
              className="flex w-full items-center justify-between p-3 text-sm font-medium hover:bg-muted/40 transition-colors"
            >
              <span>Дополнительно (вставки, поставщик, фото)</span>
              {extraSectionOpen ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
            </button>
            
            {extraSectionOpen && (
              <div className="grid gap-4 p-3 border-t border-border/50">
                {/* Вставки и Описание */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-2">
                    <Label htmlFor="p-stones">Вставки / камни</Label>
                    <Input id="p-stones" value={form.stones} onChange={(e) => setField("stones", e.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="p-desc">Описание</Label>
                    <Input id="p-desc" value={form.description} onChange={(e) => setField("description", e.target.value)} />
                  </div>
                </div>

                {/* Поставщик */}
                <div className="grid gap-3 rounded-xl border border-border bg-muted/30 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-medium">Поставщик</div>
                    <label
                      className={cn(
                        "inline-flex items-center gap-2 text-xs font-medium",
                        product?.consignment_operation_id
                          ? "cursor-not-allowed text-emerald-600"
                          : "cursor-pointer text-primary",
                      )}
                      title={
                        product?.consignment_operation_id
                          ? "Операция уже записана и не может быть отменена"
                          : "Операция будет записана после нажатия «Сохранить»"
                      }
                    >
                      <input
                        type="checkbox"
                        checked={consignmentChecked}
                        disabled={saving || Boolean(product?.consignment_operation_id)}
                        onChange={(e) => setConsignmentChecked(e.target.checked)}
                        className="h-4 w-4 rounded border-border accent-primary"
                      />
                      <span className="inline-flex items-center gap-1">
                        {product?.consignment_operation_id && <CheckCircle2 className="h-3.5 w-3.5" />}
                        Взято на реализацию
                      </span>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="grid gap-2">
                      <Label htmlFor="p-supplier-name">Имя / компания</Label>
                      <Input
                        id="p-supplier-name"
                        placeholder="Иванов И.И."
                        value={form.supplier_name ?? ""}
                        onChange={(e) => setField("supplier_name", e.target.value)}
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="p-supplier-phone">Телефон</Label>
                      <Input
                        id="p-supplier-phone"
                        placeholder="+996 700 000 000"
                        value={form.supplier_phone ?? ""}
                        onChange={(e) => setField("supplier_phone", e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                {/* Фотографии */}
                <div>
                  <ProductImages images={form.images} onChange={(next) => setField("images", next)} />
                </div>
              </div>
            )}
          </div>
        </div>

        {shopFrozen && (
          <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
            Из-за неоплаты добавление, изменение и удаление товаров отключены. Продажи и касса продолжают работать.
          </p>
        )}
        <DialogFooter className="gap-2 sm:justify-between">
          <div className={cn("grid w-full grid-cols-2 gap-2 sm:w-auto", !product && onPrintLabel && "sm:grid-cols-3")}>
            <Button type="button" variant="outline" disabled={saving} onClick={cancel}>
              Отмена
            </Button>
            <Button type="button" onClick={() => void submit()} disabled={saving || !online || shopFrozen}>
              {saving ? (
                <span className="flex items-center gap-2">
                  <InlineLoader />
                  Сохранение...
                </span>
              ) : (
                product ? "Сохранить" : "Добавить"
              )}
            </Button>
            {!product && onPrintLabel && (
              <Button
                type="button"
                variant="secondary"
                className="col-span-2 sm:col-span-1"
                onClick={() => void submit(true)}
                disabled={saving || !online || shopFrozen}
              >
                {saving ? (
                  <span className="flex items-center gap-2">
                    <InlineLoader />
                    Сохранение...
                  </span>
                ) : (
                  "Добавить и распечатать"
                )}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  )
}