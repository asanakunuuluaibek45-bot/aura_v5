"use server"

import { createClient } from "@/lib/supabase/server"
import { revalidatePath } from "next/cache"
import type { Profile } from "@/lib/types"
import { normalizeReceiptTypeSetting, type ReceiptTypeSetting } from "@/lib/receipt-type"
import { toShopLocation, type ShopLocation } from "@/lib/shop-location"
import {
  requireAdminContext,
  requireApprovedContext,
  requireSuperAdminContext,
} from "@/lib/supabase/request-context"

async function requireProfile() {
  const ctx = await requireApprovedContext()
  return { ...ctx, profile: ctx.profile as Profile }
}

async function requireAdmin() {
  const ctx = await requireAdminContext()
  return { ...ctx, profile: ctx.profile as Profile }
}

async function requireSuperAdmin() {
  const ctx = await requireSuperAdminContext()
  return { ...ctx, profile: ctx.profile as Profile }
}

export type CabinetData = {
  team: Profile[]
  requests: Profile[]
  defaultBonusRate: number
  /** Тип чека по умолчанию в кассе (миграция 007). */
  defaultReceiptType: ReceiptTypeSetting
  shopAddress: string
  /** Точка магазина на карте 2GIS (миграция 041); null, если не задана. */
  shopLocation: ShopLocation | null
  sellerDiscountBelowVisiblePercent: number
  /** Первый администратор бизнеса (миграция 038); null, если неизвестен. */
  ownerId: string | null
}

/**
 * Настройка типа чека читается отдельным запросом: если миграция 007 ещё
 * не применена, касса просто спрашивает тип чека, а остальной кабинет работает.
 */
async function readDefaultReceiptType(
  supabase: Awaited<ReturnType<typeof requireApprovedContext>>["supabase"],
  shopId: string | null,
): Promise<ReceiptTypeSetting> {
  if (!shopId) return "fiscal"
  const { data, error } = await supabase
    .from("shop_settings")
    .select("default_receipt_type")
    .eq("shop_id", shopId)
    .maybeSingle()
  if (error) return "fiscal"
  const storedValue = (data as { default_receipt_type?: unknown } | null)?.default_receipt_type
  return storedValue == null ? "fiscal" : normalizeReceiptTypeSetting(storedValue)
}

async function readSellerDiscountBelowVisiblePercent(
  supabase: Awaited<ReturnType<typeof requireApprovedContext>>["supabase"],
  shopId: string | null,
): Promise<number> {
  if (!shopId) return 0
  const { data, error } = await supabase
    .from("shop_settings")
    .select("seller_discount_below_visible_percent")
    .eq("shop_id", shopId)
    .maybeSingle()
  if (error) return 0
  const value = Number((data as { seller_discount_below_visible_percent?: unknown } | null)
    ?.seller_discount_below_visible_percent)
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0
}

/** Данные кабинета с учётом роли: супер-админ видит всех, админ — своих продавцов. */
export async function getCabinetData(): Promise<CabinetData> {
  const { supabase, profile, shopId } = await requireProfile()

  const defaultReceiptType = await readDefaultReceiptType(supabase, shopId)
  const sellerDiscountBelowVisiblePercent = await readSellerDiscountBelowVisiblePercent(supabase, shopId)

  if (profile.role === "seller") {
    return {
      team: [],
      requests: [],
      defaultBonusRate: profile.bonus_rate ?? 2,
      defaultReceiptType,
      shopAddress: "",
      shopLocation: null,
      sellerDiscountBelowVisiblePercent,
      ownerId: null,
    }
  }

  const isSuper = profile.role === "super_admin"

  // Супер-админ читает сотрудников своего (или impersonated) магазина.
  const { data: all, error } = shopId
    ? await supabase
        .from("profiles")
        .select("*")
        .eq("shop_id", shopId)
        .order("created_at", { ascending: false })
    : { data: [], error: null }
  if (error) throw error

  let rows = (all as Profile[]) ?? []
  const { data: settings } = shopId
    ? await supabase
        .from("shop_settings")
        .select("default_bonus_rate, shop_address")
        .eq("shop_id", shopId)
        .maybeSingle()
    : { data: null }
  // Separate read: before migration 041 the columns are missing, and that must not
  // blank the bonus rate and address loaded above.
  const { data: location } = shopId
    ? await supabase
        .from("shop_settings")
        .select("shop_lat, shop_lng")
        .eq("shop_id", shopId)
        .maybeSingle()
    : { data: null }

  // Админ видит всех администраторов и продавцов своего магазина.
  const team = rows.filter(
    (p) => p.id !== profile.id && p.status === "approved" && (p.role === "admin" || p.role === "seller"),
  )

  const businessId = (profile as Profile & { business_id?: string | null }).business_id ?? null
  let ownerId: string | null = null
  if (businessId) {
    const { data: owner, error: ownerError } = await supabase.rpc("my_business_owner_id")
    if (!ownerError && typeof owner === "string") ownerId = owner
  }
  if (!isSuper && ownerId === profile.id) {
    // Владелец одобряет заявки во все филиалы бизнеса.
    const { data: branchPending, error: branchError } = await supabase.rpc("owner_list_pending_requests")
    if (!branchError && Array.isArray(branchPending)) rows = mergeById(rows, branchPending as Profile[])
  }

  // Супер-админ видит заявки из ВСЕХ магазинов, админ — заявки своего магазина.
  let requests: Profile[] = rows.filter((p) => p.status === "pending")
  if (isSuper) {
    const { data: allPending, error: pendingError } = await supabase
      .from("profiles")
      .select("*")
      .eq("status", "pending")
      .order("created_at", { ascending: false })
    if (pendingError) throw pendingError
    requests = (allPending as Profile[]) ?? []
  }

  return {
    team,
    requests,
    defaultBonusRate: Number(settings?.default_bonus_rate ?? 2),
    defaultReceiptType,
    sellerDiscountBelowVisiblePercent,
    shopAddress: typeof settings?.shop_address === "string" ? settings.shop_address : "",
    shopLocation: toShopLocation(location?.shop_lat, location?.shop_lng),
    ownerId,
  }
}

/** Update an admin's own contact details and the currently authorized branch address. */
export async function updateAdminShopProfile(input: {
  fullName: string
  phone: string
  shopAddress: string
  shopLocation?: ShopLocation | null
}) {
  const { supabase, profile, shopId } = await requireAdmin()
  if (profile.role !== "admin") throw new Error("Недостаточно прав")
  if (!shopId) throw new Error("Сначала выберите магазин")

  const fullName = typeof input?.fullName === "string" ? input.fullName.trim() : ""
  const phone = typeof input?.phone === "string" ? input.phone.trim() : ""
  const shopAddress = typeof input?.shopAddress === "string" ? input.shopAddress.trim() : ""
  if (!fullName || fullName.length > 160) throw new Error("Укажите имя длиной до 160 символов")
  if (phone.length > 50) throw new Error("Телефон не должен превышать 50 символов")
  if (!shopAddress || shopAddress.length > 240) throw new Error("Укажите адрес магазина длиной до 240 символов")
  const location = input?.shopLocation ? toShopLocation(input.shopLocation.lat, input.shopLocation.lng) : null
  if (input?.shopLocation && !location) throw new Error("Некорректная точка магазина на карте")

  // Without a point the location keys are omitted: migration 041 then clears the point,
  // and a database still on 027 keeps working.
  const { error } = await supabase.rpc("save_active_shop_admin_profile", {
    _full_name: fullName,
    _phone: phone || null,
    _shop_address: shopAddress,
    ...(location ? { _shop_lat: location.lat, _shop_lng: location.lng } : {}),
  })
  if (error) {
    if (["PGRST202", "42883"].includes(error.code ?? "")) {
      throw new Error(
        location
          ? "Сначала примените SQL-миграцию 041_shop_location.sql"
          : "Сначала примените SQL-миграцию 027_admin_shop_profile_and_required_address.sql",
      )
    }
    throw new Error("Не удалось сохранить данные: " + error.message)
  }
  revalidatePath("/crm")
  revalidatePath("/crm/pos")
}

/** Тип чека по умолчанию для кассы — администратор магазина или супер-админ. */
export async function setDefaultReceiptType(value: ReceiptTypeSetting) {
  const { supabase, shopId } = await requireAdmin()
  if (!shopId) throw new Error("Сначала выберите магазин")
  if (value !== "ask" && value !== "fiscal" && value !== "non_fiscal") {
    throw new Error("Выберите корректный тип чека")
  }
  const { data, error } = await supabase
    .from("shop_settings")
    .update({ default_receipt_type: value, updated_at: new Date().toISOString() })
    .eq("shop_id", shopId)
    .select("default_receipt_type")
    .maybeSingle()
  if (error) {
    if (["42703", "PGRST204"].includes(error.code ?? "")) {
      throw new Error("Сначала примените SQL-миграцию supabase/migrations/007_fiscal_receipts.sql")
    }
    throw new Error(`Не удалось сохранить тип чека: ${error.message}`)
  }
  if (!data) throw new Error("Настройки магазина не найдены")
  revalidatePath("/")
  revalidatePath("/crm")
}

/** Настраивает разрешённое снижение ниже видимой закупочной цены — только admin магазина. */
export async function setSellerDiscountBelowVisiblePercent(value: number) {
  const { supabase, profile, shopId } = await requireAdmin()
  if (profile.role !== "admin") throw new Error("Только администратор магазина может менять это ограничение")
  if (!shopId) throw new Error("Сначала выберите магазин")
  const percent = Number(value)
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw new Error("Укажите процент от 0 до 100")
  }

  const { data, error } = await supabase
    .from("shop_settings")
    .update({
      seller_discount_below_visible_percent: percent,
      updated_at: new Date().toISOString(),
    })
    .eq("shop_id", shopId)
    .select("seller_discount_below_visible_percent")
    .maybeSingle()
  if (error) {
    if (["42703", "PGRST204"].includes(error.code ?? "")) {
      throw new Error("Сначала примените миграцию 034_seller_price_floor.sql")
    }
    throw new Error(`Не удалось сохранить ограничение цены: ${error.message}`)
  }
  if (!data) throw new Error("Настройки магазина не найдены")
  revalidatePath("/crm")
}

/**
 * Одобрить заявку. Супер-админ — из любого магазина (superadmin_approve_request).
 * Администратор магазина — только заявки своего магазина; админов одобряет
 * только владелец (shop_review_member, миграция 038).
 */
export async function approveRequest(id: string, role: "admin" | "seller") {
  const { supabase, profile } = await requireAdmin()
  if (role !== "admin" && role !== "seller") throw new Error("Недопустимая роль")
  const { error } = profile.role === "super_admin"
    ? await supabase.rpc("superadmin_approve_request", { _profile_id: id, _role: role })
    : await supabase.rpc("shop_review_member", { _profile_id: id, _approve: true, _role: role })
  if (error) throw new Error(`Не удалось одобрить заявку: ${migrationHint(error) ?? error.message}`)
  revalidatePath("/")
  revalidatePath("/crm")
}

/** Отклонить заявку: супер-админ — любую, администратор — своего магазина. */
export async function rejectRequest(id: string) {
  const { supabase, profile } = await requireAdmin()
  const { error } = profile.role === "super_admin"
    ? await supabase.rpc("superadmin_reject_request", { _profile_id: id })
    : await supabase.rpc("shop_review_member", { _profile_id: id, _approve: false })
  if (error) throw new Error(`Не удалось отклонить заявку: ${migrationHint(error) ?? error.message}`)
  revalidatePath("/")
  revalidatePath("/crm")
}

function mergeById(a: Profile[], b: Profile[]) {
  const seen = new Set(a.map((p) => p.id))
  return [...a, ...b.filter((p) => !seen.has(p.id))]
}

function migrationHint(error: { code?: string }) {
  return ["PGRST202", "42883"].includes(error.code ?? "")
    ? "сначала примените миграцию 038_shop_owner_team.sql"
    : null
}

/**
 * Убрать сотрудника из магазина (shop_remove_member, миграция 038). Аккаунт не
 * удаляется — иначе каскадом пропали бы его продажи и товары; доступ отзывается.
 * Владелец — любого, кроме себя; администратор — продавцов своего магазина;
 * владельца не может убрать никто, кроме супер-админа.
 */
export async function removeMember(id: string) {
  const { supabase } = await requireAdmin()
  if (typeof id !== "string" || !id) throw new Error("Сотрудник не найден")

  const { error } = await supabase.rpc("shop_remove_member", { _profile_id: id })
  if (error) throw new Error(migrationHint(error) ?? error.message)
  revalidatePath("/")
  revalidatePath("/crm")
}

/** Права продавца: оптовая цена и добавление товаров (миграция 035). */
export async function setSellerPermissions(
  id: string,
  permissions: { canManageWholesalePrice: boolean; canAddProducts: boolean },
) {
  const { supabase, shopId } = await requireAdmin()
  const { data: target } = await supabase.from("profiles").select("*").eq("id", id).single()
  const t = target as Profile | null
  if (!t || t.shop_id !== shopId) throw new Error("Сотрудник не найден")
  if (t.role !== "seller") throw new Error("Права настраиваются только для продавцов")

  const { error } = await supabase.rpc("set_seller_permissions", {
    _user_id: id,
    _can_manage_wholesale_price: Boolean(permissions.canManageWholesalePrice),
    _can_add_products: Boolean(permissions.canAddProducts),
  })
  if (error) throw error
  revalidatePath("/")
  revalidatePath("/crm")
}

/** Персональный процент бонусов сотрудника. */
export async function setMemberBonusRate(id: string, rate: number) {
  const { supabase, profile, shopId } = await requireAdmin()
  const value = Math.max(0, Math.min(100, Number(rate) || 0))

  const { data: target } = await supabase.from("profiles").select("*").eq("id", id).single()
  const t = target as Profile | null
  if (!t || t.shop_id !== shopId) throw new Error("Сотрудник не найден")
  if (profile.role !== "super_admin" && t.role !== "seller" && t.id !== profile.id) {
    throw new Error("Недостаточно прав")
  }

  const { error } = await supabase.rpc("set_bonus_rate", { _user_id: id, _rate: value })
  if (error) throw error
  revalidatePath("/")
  revalidatePath("/crm")
}

/** Общий процент бонусов по магазину — только супер-админ. */
export async function setDefaultBonusRate(rate: number) {
  const { supabase, shopId } = await requireSuperAdmin()
  const value = Math.max(0, Math.min(100, Number(rate) || 0))
  if (!shopId) throw new Error("Сначала выберите магазин")
  const { error } = await supabase
    .from("shop_settings")
    .upsert(
      { shop_id: shopId, default_bonus_rate: value, updated_at: new Date().toISOString() },
      { onConflict: "shop_id" },
    )
  if (error) throw error
  revalidatePath("/")
}

/** Отметка присутствия — вызывается клиентом раз в минуту. */
export async function touchPresence() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return
  await supabase.rpc("touch_presence")
}

/** Обнулить бонусный баланс сотрудника — только админ / супер-админ. */
export async function resetBonusPoints(id: string) {
  const { supabase, profile, shopId } = await requireAdmin()

  const { data: target } = await supabase.from("profiles").select("*").eq("id", id).single()
  const t = target as Profile | null
  if (!t || t.shop_id !== shopId) throw new Error("Сотрудник не найден")

  // Имя параметра функции — _user_id (ранее передавался неверный target_id,
  // из-за чего админы и супер-админы получали ошибку).
  const { error } = await supabase.rpc("reset_bonus_points", { _user_id: id })
  if (error) throw error
  revalidatePath("/")
  revalidatePath("/crm")
}

/** Установить точное количество бонусных баллов сотрудника — админ / супер-админ. */
export async function setBonusPoints(id: string, points: number) {
  const { supabase, profile, shopId } = await requireAdmin()
  const value = Math.max(0, Number(points) || 0)

  const { data: target } = await supabase.from("profiles").select("*").eq("id", id).single()
  const t = target as Profile | null
  if (!t || t.shop_id !== shopId) throw new Error("Сотрудник не найден")

  const { error } = await supabase.rpc("set_bonus_points", { _user_id: id, _points: value })
  if (error) throw error
  revalidatePath("/")
  revalidatePath("/crm")
}
