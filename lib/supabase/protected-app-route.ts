const protectedRoutePaths = new Set([
  "/crm",
  "/crm/announcements",
  "/crm/cabinet",
  "/crm/customers",
  "/crm/inventory",
  "/crm/money",
  "/crm/notifications",
  "/crm/pos",
  "/crm/reports",
  "/crm/revisions",
  "/crm/showcase",
  "/crm/stores",
  "/crm/suppliers",
  "/announcements",
  "/cabinet",
  "/customers",
  "/inventory",
  "/money",
  "/notifications",
  "/pos",
  "/reports",
  "/revisions",
  "/showcase",
  "/stores",
  "/suppliers",
  "/admin",
  "/admin/announcements",
  "/admin/branch-requests",
  "/admin/marketplace",
  "/admin/notifications",
  "/admin/shops",
  "/admin/users",
])

export function isProtectedAppRoute(pathname: string): boolean {
  const normalizedPath = pathname === "/" ? "/" : pathname.replace(/\/+$/, "")
  return (
    protectedRoutePaths.has(normalizedPath) ||
    /^\/admin\/shops\/[^/]+$/.test(normalizedPath)
  )
}
