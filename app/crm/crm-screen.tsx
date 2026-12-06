import { redirect } from "next/navigation"
import { getRequestCrmContext } from "@/lib/supabase/request-context"
import type { Profile } from "@/lib/types"
import { PendingScreen } from "@/components/crm/screens/sklad/add-edit-Product/pending-screen"
import { Dashboard } from "@/components/crm/dashboard"
import type { ScreenId } from "@/components/crm/app-nav"
import { getProducts } from "@/app/actions/products"
import { getSales } from "@/app/actions/sales"
import { getSaleReturns } from "@/app/actions/returns"
import { getCabinetData } from "@/app/actions/cabinet"
import { getCashData } from "@/app/actions/cash"
import { getMetalRates } from "@/app/actions/rates"
import { getClients } from "@/app/actions/clients"
import { getSuperAdminShops } from "@/app/actions/superadmin"
import type { ShopBillingRow } from "@/app/actions/superadmin"
import { getSupplierDebtData } from "@/app/actions/suppliers"
import { getMyBranchCreationRequest, getOwnShopPublicState } from "@/app/actions/shops"
import type { BranchCreationRequest } from "@/app/actions/shops"
import { BranchFeatureNotice } from "@/components/crm/branch-feature-notice"
import { shouldBlockMultiBranchScreen } from "@/lib/branches/ui-policy"
import { ShopFreezeProvider } from "@/hooks/use-online"

/**
 * Общий серверный экран CRM. Каждый раздел имеет собственный URL
 * (/crm/pos, /crm/showcase, /crm/inventory, /crm/customers, /crm/reports,
 * /crm/stores, /crm/notifications, /crm/suppliers, /crm/cabinet) и рендерит этот компонент
 * со своим значением `screen`.
 */
export async function CrmScreen({ screen }: { screen: ScreenId }) {
  const { supabase, user, profile, shopId: activeShopId, branchContext } = await getRequestCrmContext()
  if (!user) redirect("/auth/login")

  // Любой пользователь (включая основателя магазина) должен быть подтверждён суперадмином.
  // Авто-подтверждение намеренно отключено в v18.
  const typed = profile as Profile | null

  // Если профиль не подтверждён — показываем экран ожидания, не вызывая никаких action-функций.
  if (!typed || typed.status !== "approved" || !typed.role) {
    return <PendingScreen profile={typed} email={user.email ?? ""} />
  }

  if (shouldBlockMultiBranchScreen(screen, branchContext)) {
    return <BranchFeatureNotice />
  }

  const { data: businessRow } = branchContext.businessId
    ? await supabase
        .from("businesses")
        .select("business_name")
        .eq("id", branchContext.businessId)
        .maybeSingle()
    : { data: null }
  const businessName =
    typeof businessRow?.business_name === "string" ? businessRow.business_name : null

  const isSuperAdmin = typed.role === "super_admin"
  // A global super admin without a selected store should land on the store
  // selector instead of trying to initialize store-specific CRM data.
  if (isSuperAdmin && !activeShopId) {
    if (screen !== "shops" && screen !== "notifications") redirect("/crm/stores")
    const superAdminShops = await getSuperAdminShops()
    return (
      <Dashboard
        screen={screen}
        profile={typed}
        branchContext={branchContext}
        businessName={businessName}
        products={[]}
        sales={[]}
        returns={[]}
        cabinet={{
          team: [],
          requests: [],
          defaultBonusRate: 2,
          defaultReceiptType: "fiscal",
          shopAddress: "",
          shopLocation: null,
          sellerDiscountBelowVisiblePercent: 0,
          ownerId: null,
        }}
        cash={{ operations: [], presets: [] }}
        supplierDebts={{ operations: [], suppliers: [], profiles: [] }}
        rates={[]}
        email={user.email ?? ""}
        clients={[]}
        superAdminShops={superAdminShops}
      />
    )
  }

  // История долга поставщиков не ограничена по размеру. Загружаем её только
  // при первом открытии соответствующего раздела, а не при старте кассы.
  // Оборачиваем в try/catch: если сессия устарела или профиль изменился между запросами — редиректим.
  let products, sales, returns, cabinet, cash, rates, clients, supplierDebts, superAdminShops, publicStorefrontState, branchCreationRequest, freezeSettings
  let shopFrozen = false
  try {
    ;[products, sales, returns, cabinet, cash, rates, clients, supplierDebts, superAdminShops, publicStorefrontState, branchCreationRequest, freezeSettings] =
      await Promise.all([
        getProducts(),
        getSales(),
        getSaleReturns(),
        getCabinetData(),
        getCashData(),
        getMetalRates(),
        getClients(),
        screen === "suppliers"
          ? getSupplierDebtData()
          : Promise.resolve({ operations: [], suppliers: [], profiles: [] }),
        isSuperAdmin ? getSuperAdminShops() : Promise.resolve([] as ShopBillingRow[]),
        typed.role === "admin" ? getOwnShopPublicState() : Promise.resolve({ enabled: true, canToggle: false }),
        typed.role === "admin" ? getMyBranchCreationRequest() : Promise.resolve(null),
        activeShopId
          ? supabase
              .from("shop_settings")
              .select("is_frozen, subscription_status")
              .eq("shop_id", activeShopId)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ])
    if (freezeSettings?.error) throw new Error("Не удалось проверить статус доступа магазина")
    shopFrozen = Boolean(
      freezeSettings?.data?.is_frozen || freezeSettings?.data?.subscription_status === "frozen",
    )
  } catch (err) {
    const msg = err instanceof Error ? err.message : ""
    // Профиль стал неактивным между двумя запросами — показываем экран ожидания.
    if (msg.includes("подтверждён") || msg.includes("не подтверждён") || msg.includes("not approved")) {
      const { data: freshProfile } = await supabase.from("profiles").select("*").eq("id", user.id).single()
      return <PendingScreen profile={freshProfile as Profile | null} email={user.email ?? ""} />
    }
    // Сессия истекла — отправляем на логин.
    if (msg.includes("Сессия") || msg.includes("Требуется вход") || msg.includes("Войдите")) {
      redirect("/auth/login")
    }
    throw err
  }

  return (
    <ShopFreezeProvider shopId={activeShopId} initialFrozen={shopFrozen}>
      <Dashboard
        screen={screen}
        profile={typed}
        branchContext={branchContext}
        businessName={businessName}
        products={products!}
        sales={sales!}
        returns={returns!}
        cabinet={cabinet!}
        cash={cash!}
        supplierDebts={supplierDebts!}
        rates={rates!}
        email={user.email ?? ""}
        clients={clients!}
        superAdminShops={isSuperAdmin ? superAdminShops : undefined}
        publicStorefrontState={publicStorefrontState}
        branchCreationRequest={branchCreationRequest as BranchCreationRequest | null}
      />
    </ShopFreezeProvider>
  )
}
