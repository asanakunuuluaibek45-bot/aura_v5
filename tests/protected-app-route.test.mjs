import test from "node:test"
import assert from "node:assert/strict"
import { isProtectedAppRoute } from "../lib/supabase/protected-app-route.ts"

test("protects known CRM routes and their /crm aliases", () => {
  for (const path of ["/crm", "/crm/pos", "/pos", "/inventory/", "/stores"]) {
    assert.equal(isProtectedAppRoute(path), true, `${path} should require login`)
  }
})

test("protects admin routes, including shop detail pages", () => {
  for (const path of ["/admin", "/admin/branch-requests", "/admin/shops", "/admin/shops/shop-123"]) {
    assert.equal(isProtectedAppRoute(path), true, `${path} should require login`)
  }
})

test("leaves public and unknown paths for normal Next.js routing", () => {
  for (const path of ["/", "/for-shops", "/store/shop-123", "/auth/login", "/sitemap.xml", "/&", "/not-a-page"]) {
    assert.equal(isProtectedAppRoute(path), false, `${path} should not be treated as a private route`)
  }
})
