/**
 * Права продавца, которые администратор включает в кабинете
 * (колонки profiles.can_manage_wholesale_price и profiles.can_add_products,
 * миграция 035). Администратор и супер-админ имеют все права.
 */
export type PermissionHolder = {
  role: string | null
  can_manage_wholesale_price?: boolean | null
  can_add_products?: boolean | null
} | null | undefined

function isAdmin(holder: PermissionHolder): boolean {
  return holder?.role === "admin" || holder?.role === "super_admin"
}

/** Видит и вводит оптовую цену в карточке товара. */
export function canManageWholesalePrice(holder: PermissionHolder): boolean {
  if (isAdmin(holder)) return true
  // Добавление товаров требует оптовую цену, поэтому включает и её.
  return holder?.role === "seller" && Boolean(holder.can_manage_wholesale_price || holder.can_add_products)
}

/** Может создавать товары через карточку склада. */
export function canAddProducts(holder: PermissionHolder): boolean {
  if (isAdmin(holder)) return true
  return holder?.role === "seller" && Boolean(holder.can_add_products)
}
