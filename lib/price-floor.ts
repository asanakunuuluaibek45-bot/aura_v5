/** Seller's price floor, rounded up to the next whole som. */
export function calculateSellerMinimumPrice(
  purchasePriceVisible: number | null | undefined,
  purchasePrice: number,
  discountBelowVisiblePercent: number,
): number {
  const basePrice = purchasePriceVisible ?? purchasePrice
  const safeBasePrice = Number.isFinite(basePrice) ? Math.max(0, basePrice) : 0
  const percent = Number.isFinite(discountBelowVisiblePercent)
    ? Math.min(100, Math.max(0, discountBelowVisiblePercent))
    : 0

  return Math.ceil(safeBasePrice * (1 - percent / 100))
}
