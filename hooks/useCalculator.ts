"use client"

import { useCallback, useMemo } from "react"
import {
  calculateGramFromTotal,
  calculateTotalFromGram,
  round,
  toNumber,
} from "@/lib/price-calculation"

export {
  calculateGramFromTotal,
  calculateTotalFromGram,
  round,
  toNumber,
} from "@/lib/price-calculation"

/**
 * Хук расчёта стоимости изделия/лома на стороне клиента.
 * Вся арифметика «цена за грамм × вес» и обратная «цена ÷ вес» живёт здесь,
 * чтобы компоненты оставались декларативными.
 */
export function useCalculator() {
  /** Итоговая цена = вес × цена за грамм. */
  const totalFromGram = useCallback(calculateTotalFromGram, [])

  /** Цена за грамм = итоговая цена ÷ вес. */
  const gramFromTotal = useCallback(calculateGramFromTotal, [])

  /** Стоимость лома по рыночному курсу металла. */
  const scrapTotal = useCallback(
    (weight: unknown, ratePerGram: unknown) => round(toNumber(weight) * toNumber(ratePerGram)),
    [],
  )

  /** Цена после скидки (в сомах или процентах). */
  const withDiscount = useCallback(
    (price: unknown, { som, percent }: { som?: unknown; percent?: unknown } = {}) => {
      const base = toNumber(price)
      const discount = som !== undefined && toNumber(som) > 0 ? toNumber(som) : (base * toNumber(percent)) / 100
      return Math.max(0, round(base - discount))
    },
    [],
  )

  const margin = useCallback(
    (sale: unknown, cost: unknown) => round(toNumber(sale) - toNumber(cost)),
    [],
  )

  const marginPercent = useCallback((sale: unknown, cost: unknown) => {
    const s = toNumber(sale)
    if (s <= 0) return 0
    return round(((s - toNumber(cost)) / s) * 100, 1)
  }, [])

  return useMemo(
    () => ({ totalFromGram, gramFromTotal, scrapTotal, withDiscount, margin, marginPercent, toNumber, round }),
    [totalFromGram, gramFromTotal, scrapTotal, withDiscount, margin, marginPercent],
  )
}
