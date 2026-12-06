/** Optional map point of a shop (2GIS). Kept free of imports so tests can run it in a VM. */
export type ShopLocation = { lat: number; lng: number }

/** Default map center when nothing better is known: Bishkek. */
export const BISHKEK_CENTER: ShopLocation = { lat: 42.8746, lng: 74.5698 }

export function isValidShopLocation(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  )
}

/**
 * Valid pair → point rounded to 6 decimals (~0.1 m), otherwise null. Rounding keeps
 * the JSON form plain decimal, which the sign-up trigger parses from user metadata.
 */
export function toShopLocation(lat: unknown, lng: unknown): ShopLocation | null {
  if (!isValidShopLocation(lat, lng)) return null
  const round = (value: number) => Math.round(value * 1e6) / 1e6 || 0
  return { lat: round(lat as number), lng: round(lng as number) }
}

/** 2GIS place link: opens the point in the 2GIS site or app. */
export function twoGisPlaceUrl(location: ShopLocation): string {
  return `https://2gis.kg/geo/${location.lng},${location.lat}`
}

/** 2GIS route link with an empty start, so 2GIS uses the visitor's position. */
export function twoGisDirectionsUrl(location: ShopLocation): string {
  return `https://2gis.kg/directions/points/%7C${location.lng}%2C${location.lat}`
}

export function twoGisGeocodeUrl(query: string, key: string): string {
  const params = new URLSearchParams({ q: query.trim(), fields: "items.point", key })
  return `https://catalog.api.2gis.com/3.0/items/geocode?${params.toString()}`
}

/** First point of a 2GIS Geocoder response, or null when nothing usable was found. */
export function parseGeocodeResponse(body: unknown): ShopLocation | null {
  if (!body || typeof body !== "object") return null
  const result = (body as { result?: { items?: unknown } }).result
  if (!result || !Array.isArray(result.items)) return null
  for (const item of result.items) {
    const point = (item as { point?: { lat?: unknown; lon?: unknown } } | null)?.point
    const location = point ? toShopLocation(point.lat, point.lon) : null
    if (location) return location
  }
  return null
}
