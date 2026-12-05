/**
 * Обязательность цен в карточке товара. Смысл полей — `.ai/PROJECT_RULES.md`,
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
  purchase_price_visible: number
}

export const PRICE_REQUIRED_MESSAGES = {
  purchase_price: "Укажите оптовую цену больше 0",
  purchase_price_visible: "Укажите цену продажи больше 0",
} as const

/**
 * Оптовая цена и цена продажи видны только администратору, поэтому требуются
 * лишь когда поля показаны (`requirePrices`); иначе продавец не смог бы
 * сохранить товар.
 */
export function validateProductPrices(
  prices: ProductPriceInput,
  requirePrices: boolean,
): ProductPriceErrors {
  if (!requirePrices) return {}
  const errors: ProductPriceErrors = {}
  if (!(Number(prices.purchase_price) > 0)) {
    errors.purchase_price = PRICE_REQUIRED_MESSAGES.purchase_price
  }
  if (!(Number(prices.purchase_price_visible) > 0)) {
    errors.purchase_price_visible = PRICE_REQUIRED_MESSAGES.purchase_price_visible
  }
  return errors
}
