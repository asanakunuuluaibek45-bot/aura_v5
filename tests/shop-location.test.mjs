import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import vm from "node:vm"

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

const source = read("lib/shop-location.ts").replace(/^export\s+/gm, "")
const context = vm.createContext({ URLSearchParams })
vm.runInContext(
  `${stripTypeScriptTypes(source, { mode: "strip" })}
globalThis.helpers = {
  BISHKEK_CENTER, isValidShopLocation, toShopLocation, twoGisPlaceUrl,
  twoGisDirectionsUrl, twoGisGeocodeUrl, parseGeocodeResponse,
}`,
  context,
)
const {
  BISHKEK_CENTER,
  isValidShopLocation,
  toShopLocation,
  twoGisPlaceUrl,
  twoGisDirectionsUrl,
  twoGisGeocodeUrl,
  parseGeocodeResponse,
} = context.helpers
const plain = (value) => JSON.parse(JSON.stringify(value))

test("coordinates are validated by type and range", () => {
  assert.equal(isValidShopLocation(42.87, 74.57), true)
  assert.equal(isValidShopLocation(90, 180), true)
  assert.equal(isValidShopLocation(-90, -180), true)
  assert.equal(isValidShopLocation(90.0001, 0), false)
  assert.equal(isValidShopLocation(0, -180.5), false)
  assert.equal(isValidShopLocation(Number.NaN, 0), false)
  assert.equal(isValidShopLocation(0, Number.POSITIVE_INFINITY), false)
  assert.equal(isValidShopLocation("42.8", 74.5), false)
  assert.equal(isValidShopLocation(null, null), false)
  assert.equal(isValidShopLocation(42.8, undefined), false)
})

test("a location is a rounded pair or null", () => {
  assert.deepEqual(plain(toShopLocation(42.87461234567, 74.56981234567)), { lat: 42.874612, lng: 74.569812 })
  assert.deepEqual(plain(toShopLocation(-0.0000001, 0)), { lat: 0, lng: 0 })
  assert.equal(toShopLocation(42.8, null), null)
  assert.equal(toShopLocation(100, 74), null)
  // The sign-up trigger only accepts plain decimals from user metadata.
  assert.match(JSON.stringify(toShopLocation(0.000001, -0.000001)), /^\{"lat":0\.000001,"lng":-0\.000001\}$/)
  assert.deepEqual(plain(BISHKEK_CENTER), { lat: 42.8746, lng: 74.5698 })
})

test("2GIS links put longitude first", () => {
  const point = { lat: 42.8746, lng: 74.5698 }
  assert.equal(twoGisPlaceUrl(point), "https://2gis.kg/geo/74.5698,42.8746")
  assert.equal(twoGisDirectionsUrl(point), "https://2gis.kg/directions/points/%7C74.5698%2C42.8746")
})

test("geocoder URL encodes the address and requests points", () => {
  const url = new URL(twoGisGeocodeUrl("  Бишкек, ул. Киевская 1 & 2 ", "demo-key"))
  assert.equal(url.origin + url.pathname, "https://catalog.api.2gis.com/3.0/items/geocode")
  assert.equal(url.searchParams.get("q"), "Бишкек, ул. Киевская 1 & 2")
  assert.equal(url.searchParams.get("fields"), "items.point")
  assert.equal(url.searchParams.get("key"), "demo-key")
})

test("geocoder response yields the first valid point", () => {
  assert.deepEqual(
    plain(parseGeocodeResponse({ result: { items: [{ name: "x" }, { point: { lat: 42.87, lon: 74.59 } }] } })),
    { lat: 42.87, lng: 74.59 },
  )
  assert.equal(parseGeocodeResponse({ meta: { code: 404 } }), null)
  assert.equal(parseGeocodeResponse({ result: { items: [{ point: { lat: 120, lon: 74 } }] } }), null)
  assert.equal(parseGeocodeResponse(null), null)
  assert.equal(parseGeocodeResponse("oops"), null)
})

test("migration 041 adds an optional, all-or-nothing shop location", () => {
  const migration = read("supabase/migrations/041_shop_location.sql")
  const schema = read("supabase/schema.sql")
  for (const sql of [migration, schema]) {
    assert.match(sql, /shop_lat double precision/)
    assert.match(sql, /shop_lng double precision/)
    assert.match(sql, /shop_lat IS NULL AND shop_lng IS NULL/)
    // Without explicit IS NOT NULL a half-set pair makes the CHECK NULL, which passes.
    assert.match(sql, /shop_lat IS NOT NULL AND shop_lng IS NOT NULL\s+AND shop_lat BETWEEN/)
    assert.match(sql, /shop_lat BETWEEN -90 AND 90 AND shop_lng BETWEEN -180 AND 180/)
  }
  // Owners set the point wherever they set the address; the RPCs keep their security mode.
  assert.match(migration, /raw_user_meta_data ->> 'shop_lat'/)
  for (const name of ["handle_new_user", "complete_google_registration", "save_active_shop_admin_profile"]) {
    const body = migration.slice(migration.indexOf(`FUNCTION public.${name}(`))
    assert.match(body.slice(0, 600), /SECURITY DEFINER/, name)
  }
  assert.match(migration, /DROP FUNCTION IF EXISTS public\.complete_google_registration\(text, text, text, text, text\);/)
  assert.match(migration, /DROP FUNCTION IF EXISTS public\.save_active_shop_admin_profile\(text, text, text\);/)
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.complete_google_registration\(text, text, text, text, text, double precision, double precision\) TO authenticated;/)
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.save_active_shop_admin_profile\(text, text, text, double precision, double precision\) TO authenticated;/)
})

test("map UI is client-only and silent without a 2GIS key", () => {
  const loader = read("components/shared/maps/two-gis.ts")
  assert.match(loader, /process\.env\.NEXT_PUBLIC_2GIS_KEY/)
  assert.match(loader, /import\("@2gis\/mapgl"\)/)
  assert.doesNotMatch(loader, /^import .*@2gis\/mapgl"/m)
  for (const path of [
    "components/shared/maps/shop-location-picker.tsx",
    "components/public/marketplace/shop-map.tsx",
    "components/public/marketplace/store-location-map.tsx",
  ]) {
    const component = read(path)
    assert.match(component, /^"use client"/, path)
    assert.match(component, /TWO_GIS_KEY/, path)
  }
  for (const path of ["app/auth/sign-up/page.tsx", "app/auth/complete-profile/page.tsx", "components/crm/screens/kabinet/shop-profile-form.tsx"]) {
    assert.match(read(path), /<ShopLocationPicker/, path)
  }
  assert.match(read(".env.example"), /^NEXT_PUBLIC_2GIS_KEY=/m)
})

test("migration 041: joining an existing shop by name never sets or moves its point", () => {
  const sql = readFileSync(new URL("../supabase/migrations/041_shop_location.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql, /excluded\.shop_l(at|ng)/);
  assert.equal((sql.match(/shop_lat = existing\.shop_lat,/g) ?? []).length, 2);
});
