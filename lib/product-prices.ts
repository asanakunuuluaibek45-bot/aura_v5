/**
 * Правила цен в карточке товара. Смысл полей — `.ai/PROJECT_RULES.md`,
 * раздел «Цены товара»:
 * - purchase_price — оптовая (реальная закупка), обязательна;
 * - purchase_price_visible — «Цена продажи» для продавца, обязательна;
 * - sale_price — цена на этикетку, необязательна (может быть 0).
 */
export type ProductPriceErrors = {
  purchase_price?: string
  purchase_price_visible?: string
}

export type ProductPriceInput = {
  purchase_price: number
  purchase_price_visible: number | null
}

export const PRICE_REQUIRED_MESSAGES = {
  purchase_price: "Укажите оптовую цену больше 0",
  purchase_price_visible: "Укажите цену продажи больше 0",
} as const

/** Быстрые множители «Цены на этикетку» от «Цены продажи». */
export const LABEL_PRICE_MULTIPLIERS = [1, 1.5, 2] as const

/**
 * Оптовая цена и цена продажи видны только администратору, поэтому требуются
 * лишь когда поля показаны (`requirePrices`); иначе продавец не смог бы
 * сохранить товар.
 *
 * `original` — сохранённый товар при редактировании. Старые товары магазинов
 * были созданы до правила и могут иметь 0: такое поле не блокирует
 * сохранение, пока цена в нём не была указана раньше.
 */
export function validateProductPrices(
  prices: ProductPriceInput,
  requirePrices: boolean,
  original: ProductPriceInput | null = null,
): ProductPriceErrors {
  if (!requirePrices) return {}
  const errors: ProductPriceErrors = {}
  const keys = ["purchase_price", "purchase_price_visible"] as const
  for (const key of keys) {
    const wasSet = original === null || Number(original[key]) > 0
    if (wasSet && !(Number(prices[key]) > 0)) {
      errors[key] = PRICE_REQUIRED_MESSAGES[key]
    }
  }
  return errors
}

/** Цена на этикетку = цена продажи × множитель, округлённая до сома. */
export function labelPriceFromSale(salePrice: number, multiplier: number): number {
  if (!(salePrice > 0) || !(multiplier > 0)) return 0
  return Math.round(salePrice * multiplier)
}
