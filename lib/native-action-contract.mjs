// Explicit public server-action contract. Never resolve a client-provided import path.
// The packaged UI uses exactly the same actions as the PWA, over HTTPS instead
// of Next's deployment-specific server-action protocol.
export const NATIVE_ACTIONS = Object.freeze({
  "action-history": ["getActionHistory", "getActionHistoryPage", "undoAction", "getSecurityAuditPage"],
  account: ["deleteMyAccount"],
  "admin-announcements": ["getUserAnnouncementFeed", "markAnnouncementFeedViewed"],
  article: ["generateArticle", "createProduct"],
  cabinet: ["getCabinetData", "setDefaultReceiptType", "approveRequest", "rejectRequest", "removeMember", "setMemberBonusRate", "setSellerPermissions", "setDefaultBonusRate", "touchPresence", "resetBonusPoints", "setBonusPoints"],
  cash: ["getCashData", "createCashOperation", "deleteCashReasonPreset"],
  clients: ["getClients", "getClientPurchases", "getCustomerDebtData", "payCustomerDebt", "extendCustomerCreditDueDate", "setClientBlacklist", "createClient_", "updateClient", "deleteClient"],
  labels: ["saveLabelTemplate", "getLabelTemplate", "deleteLabelTemplate", "restoreShopLabelTemplates"],
  notifications: ["getNotifications", "getUnreadCount", "markNotificationRead", "markAllNotificationsRead", "approveFromNotification", "rejectFromNotification"],
  "store-notifications": ["getStoreNotifications", "getStoreNotificationUnreadCount", "markStoreNotificationRead", "markAllStoreNotificationsRead", "getStoreNotificationRecipients", "getManagedStoreNotifications", "createStoreNotification", "deleteStoreNotification"],
  products: ["getShopSeqIdForLabel", "getProducts", "getProductsPage", "getProductsByIds", "findProductBySku", "createProduct", "createScrapIntakeProduct", "updateProduct", "deleteProduct", "generateArticle"],
  "product-units": ["getProductUnitUsageCount"],
  qr: ["checkQrShop"],
  rates: ["getMetalRates", "upsertMetalRate"],
  returns: ["getSaleReturns", "getSaleReturnsInRange", "returnSaleItem"],
  sales: ["getSales", "getSalesPage", "getDailySalesSummary", "getSalesInRange", "checkout"],
  shops: ["getPublicShops", "getOwnShopPublicState", "setOwnShopPublicEnabled", "isPublicShopEnabled"],
  store: ["getPublicProductBySeqId", "getPublicProduct", "getPublicShopProducts", "getPublicMarketplaceProducts"],
  superadmin: ["getSuperAdminShops", "updateShopBilling", "setShopFrozen"],
  suppliers: ["getSupplierDebtData", "saveSupplierProfilePhoto", "deleteSupplierProfile", "takeProductOnConsignment", "adjustSupplierDebt", "paySupplierDebt"],
  team: ["getTeam", "approveMember", "rejectMember"],
  transfers: [
    "getBranchTransfers",
    "getBranchTransferDetails",
    "resolveBranchTransferScan",
    "startBranchTransfer",
    "receiveBranchTransferItems",
    "cancelBranchTransferItems",
  ],
})

export function isNativeAction(module, action) {
  return typeof module === "string" && typeof action === "string" &&
    Object.prototype.hasOwnProperty.call(NATIVE_ACTIONS, module) &&
    NATIVE_ACTIONS[module].includes(action)
}
