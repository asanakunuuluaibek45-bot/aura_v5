"use client"

import { useState, useEffect, useRef, useCallback, useMemo } from "react"
import type { Product } from "@/lib/types"
import { parseMetal, type MetalCondition } from "@/lib/metal"
import { generateArticle } from "@/app/actions/article"
import { articlePrefix } from "@/lib/article"
import { inferProductCategory } from "@/lib/product-category"
import {
  clearDraft,
  pushNameHistory,
  readDraft,
  readNameHistory,
  removeNameHistory,
  saveDraft,
} from "@/lib/name-history"
import { useCalculator } from "@/hooks/useCalculator"
import { toast } from "sonner"
import { labelPriceFromSale } from "@/lib/product-prices"

export type FormState = {
  /** UI-поле: в БД не пишется, входит в состав строки metal. */
  name: string
  category: string
  metal: string
  metal_color: string
  purity: string
  weight: number
  size: string
  sku: string
  /** «Оптовая цена» (реальная закупка, только админ). Обязательна. */
  purchase_price: number
  /** «Цена продажи» для продавца. Обязательна. Переименовано из purchase_price_seller (v20). */
  purchase_price_visible: number
  price_per_gram_sale: number
  price_per_gram_purchase: number
  /** Переименовано из price_per_gram_purchase_seller (v20). */
  price_per_gram_purchase_visible: number
  stones: string
  description: string
  /** «Цена на этикетку». Необязательна, может быть 0. */
  sale_price: number
  images: string[]
  supplier_name: string
  supplier_phone: string
}

export const EMPTY_FORM: FormState = {
  name: "",
  category: "Кольца",
  metal: "Золото 585",
  metal_color: "Жёлтое золото",
  purity: "",
  weight: 0,
  size: "",
  sku: "",
  purchase_price: 0,
  purchase_price_visible: 0,
  price_per_gram_sale: 0,
  price_per_gram_purchase: 0,
  price_per_gram_purchase_visible: 0,
  stones: "",
  description: "",
  sale_price: 0,
  images: [],
  supplier_name: "",
  supplier_phone: "",
}

/**
 * Этикетка привязана к цене продажи (×1), если она пустая или уже равна ей;
 * иначе цену на этикетку ввели вручную, и её нельзя перезаписывать.
 */
function initialLabelMultiplier(f: Pick<FormState, "sale_price" | "purchase_price_visible">): number | null {
  return f.sale_price > 0 && f.sale_price !== f.purchase_price_visible ? null : 1
}

export function useProductForm(open: boolean, product: Product | null) {
  const calc = useCalculator()
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [metalCondition, setMetalCondition] = useState<MetalCondition>("new")
  const [metalBase, setMetalBase] = useState("Золото")
  
  const [nameHistory, setNameHistory] = useState<string[]>([])
  const [skuLoading, setSkuLoading] = useState(false)
  const [skuError, setSkuError] = useState<string | null>(null)
  /** Цена на этикетку = цена продажи × множитель; null — введена вручную. */
  const [labelMultiplier, setLabelMultiplier] = useState<number | null>(1)
  
  const skuAuto = useRef(true)
  const draftRestored = useRef(false)

  // Инициализация при открытии
  useEffect(() => {
    if (!open) {
      draftRestored.current = false
      return
    }
    setNameHistory(readNameHistory())
    setSkuError(null)

    if (product) {
      skuAuto.current = false
      const parsed = parseMetal(product.metal)
      setMetalCondition(parsed.condition)
      setMetalBase(parsed.base)
      const gallery = product.images?.length
        ? product.images
        : product.image_url
        ? [product.image_url]
        : []

      setForm({
        name: product.name,
        category: product.category ?? "Кольца",
        metal: product.metal ?? "Золото 585",
        metal_color: product.metal_color ?? "",
        purity: parsed.purity,
        weight: product.weight,
        size: product.size ?? "",
        sku: product.sku ?? "",
        purchase_price: product.purchase_price,
        purchase_price_visible: product.purchase_price_visible ?? 0,
        price_per_gram_sale: product.price_per_gram_sale ?? 0,
        price_per_gram_purchase: product.price_per_gram_purchase ?? 0,
        price_per_gram_purchase_visible: product.price_per_gram_purchase_visible ?? 0,
        // is_secondary удалено из БД (v20) — вычисляется на лету из поля metal
        stones: product.stones ?? "",
        description: product.description ?? "",
        sale_price: product.sale_price,
        images: gallery,
        supplier_name: product.supplier_name ?? "",
        supplier_phone: product.supplier_phone ?? "",
      })
      setLabelMultiplier(initialLabelMultiplier({
        sale_price: product.sale_price,
        purchase_price_visible: product.purchase_price_visible ?? 0,
      }))
      return
    }

    skuAuto.current = true
    setMetalCondition("new")
    setMetalBase("Золото")
    
    if (draftRestored.current) return
    draftRestored.current = true
    const draft = readDraft<FormState>()
    if (draft && typeof draft === "object") {
      const restored = { ...EMPTY_FORM, ...draft }
      setForm(restored)
      setLabelMultiplier(initialLabelMultiplier(restored))
      toast.info("Восстановлен черновик карточки", {
        action: {
          label: "Очистить",
          onClick: () => {
            clearDraft()
            setForm(EMPTY_FORM)
            setLabelMultiplier(1)
          },
        },
      })
    } else {
      setForm(EMPTY_FORM)
      setLabelMultiplier(1)
    }
  }, [product, open])

  // Автосохранение черновика
  useEffect(() => {
    if (!open || product) return
    if (form === EMPTY_FORM) return
    const id = setTimeout(() => saveDraft(form), 400)
    return () => clearTimeout(id)
  }, [form, open, product])

  const setField = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    if (k === "name" && !product) {
      const inferredCategory = inferProductCategory(String(v))
      setForm((f) => {
        const next = { ...f, [k]: v }
        return inferredCategory !== f.category
          ? { ...next, category: inferredCategory }
          : next
      })
      return
    }

    setForm((f) => ({ ...f, [k]: v }))
  }

  /** Пересчитывает цену на этикетку от цены продажи, если она привязана. */
  const withLinkedLabel = (f: FormState, multiplier: number | null): FormState => {
    if (multiplier === null || !(f.purchase_price_visible > 0)) return f
    const total = labelPriceFromSale(f.purchase_price_visible, multiplier)
    return { ...f, sale_price: total, price_per_gram_sale: calc.gramFromTotal(f.weight, total) }
  }

  /** Привязать этикетку к цене продажи с множителем (×1, ×2, +20% = 1.2). */
  const linkLabelPrice = (multiplier: number) => {
    setLabelMultiplier(multiplier)
    setForm((f) => withLinkedLabel(f, multiplier))
  }

  // Пересчеты цен за грамм / итого
  const changeWeight = (value: number) => {
    const weight = calc.toNumber(value)
    setForm((f) => withLinkedLabel({
      ...f,
      weight,
      sale_price: f.price_per_gram_sale > 0 ? calc.totalFromGram(weight, f.price_per_gram_sale) : f.sale_price,
      purchase_price: f.price_per_gram_purchase > 0 ? calc.totalFromGram(weight, f.price_per_gram_purchase) : f.purchase_price,
      purchase_price_visible: f.price_per_gram_purchase_visible > 0 ? calc.totalFromGram(weight, f.price_per_gram_purchase_visible) : f.purchase_price_visible,
    }, labelMultiplier))
  }

  // Ручной ввод цены на этикетку отвязывает её от цены продажи.
  const changeGramSale = (value: number) => {
    const perGram = calc.toNumber(value)
    setLabelMultiplier(null)
    setForm((f) => ({ ...f, price_per_gram_sale: perGram, sale_price: calc.totalFromGram(f.weight, perGram) }))
  }

  const changeSalePrice = (value: number) => {
    const total = calc.toNumber(value)
    setLabelMultiplier(null)
    setForm((f) => ({ ...f, sale_price: total, price_per_gram_sale: calc.gramFromTotal(f.weight, total) }))
  }

  const changeGramPurchase = (value: number) => {
    const perGram = calc.toNumber(value)
    setForm((f) => ({ ...f, price_per_gram_purchase: perGram, purchase_price: calc.totalFromGram(f.weight, perGram) }))
  }

  const changePurchasePrice = (value: number) => {
    const total = calc.toNumber(value)
    setForm((f) => ({ ...f, purchase_price: total, price_per_gram_purchase: calc.gramFromTotal(f.weight, total) }))
  }

  const changeGramPurchaseVisible = (value: number) => {
    const perGram = calc.toNumber(value)
    setForm((f) => withLinkedLabel(
      { ...f, price_per_gram_purchase_visible: perGram, purchase_price_visible: calc.totalFromGram(f.weight, perGram) },
      labelMultiplier,
    ))
  }

  const changePurchasePriceVisible = (value: number) => {
    const total = calc.toNumber(value)
    setForm((f) => withLinkedLabel(
      { ...f, purchase_price_visible: total, price_per_gram_purchase_visible: calc.gramFromTotal(f.weight, total) },
      labelMultiplier,
    ))
  }

  const marginPercent = useMemo(
    () => calc.marginPercent(form.sale_price, form.purchase_price),
    [calc, form.sale_price, form.purchase_price],
  )

  const requestArticle = useCallback(
    async (category: string, metal: string, metalColor: string, force = false) => {
      if (product) return
      if (!force && !skuAuto.current) return
      const prefix = articlePrefix(category, metal, metalColor || null)
      if (!prefix) {
        setSkuError("Выберите категорию и металл")
        return
      }
      setSkuLoading(true)
      setSkuError(null)
      try {
        const { article } = await generateArticle(prefix)
        skuAuto.current = true
        setForm((f) => ({ ...f, sku: article }))
      } catch (e) {
        setSkuError(e instanceof Error ? e.message : "Не удалось получить артикул")
      } finally {
        setSkuLoading(false)
      }
    },
    [product]
  )

  /**
   * Автогенерация артикула: как только выбраны «Категория» и ��Цвет металла»,
   * артикул запрашивается с сервера. Поле в UI доступно только для чтения.
   */
  useEffect(() => {
    if (!open || product) return
    if (!form.category || !form.metal_color) return
    const prefix = articlePrefix(form.category, form.metal, form.metal_color)
    if (!prefix) return
    if (!skuAuto.current) return
    const id = setTimeout(() => {
      void requestArticle(form.category, form.metal, form.metal_color)
    }, 250)
    return () => clearTimeout(id)
    // sku намеренно не в зависимостях — иначе перегенерация зациклится
  }, [open, product, form.category, form.metal, form.metal_color, requestArticle])

  return {
    form,
    setForm,
    setField,
    metalCondition,
    setMetalCondition,
    metalBase,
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
  }
}
