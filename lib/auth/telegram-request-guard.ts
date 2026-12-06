import type { NextRequest } from "next/server"

/**
 * Accept only JSON sent by this site's own pages. A cross-site form post
 * (text/plain) would otherwise reach the endpoint with the visitor's cookies.
 */
export function isSameOriginJson(request: NextRequest) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return false
  const fetchSite = request.headers.get("sec-fetch-site")
  if (fetchSite && fetchSite !== "same-origin") return false
  const origin = request.headers.get("origin")
  return !origin || origin === request.nextUrl.origin
}
