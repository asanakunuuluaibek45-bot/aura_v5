"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowUpRight, LocateFixed, Map as MapIcon, X } from "lucide-react"
import type { PublicShopLocation } from "@/app/actions/shops"
import { Button } from "@/components/shared/ui/button"
import { TWO_GIS_KEY, useTwoGisMap } from "@/components/shared/maps/two-gis"
import { BISHKEK_CENTER, twoGisDirectionsUrl } from "@/lib/shop-location"

/** «Карта» toggle for the marketplace; hidden without a 2GIS key or shops with a map point. */
export function ShopMap({ shops }: { shops: PublicShopLocation[] }) {
  const [open, setOpen] = useState(false)
  if (!TWO_GIS_KEY || shops.length === 0) return null

  return (
    <div className="mb-8">
      <Button
        type="button"
        variant={open ? "secondary" : "outline"}
        className="gap-2 rounded-full bg-background/70 px-5"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <X aria-hidden="true" className="h-4 w-4" /> : <MapIcon aria-hidden="true" className="h-4 w-4" />}
        {open ? "Скрыть карту" : "Карта"}
      </Button>
      {open && <ShopMapView shops={shops} />}
    </div>
  )
}

function ShopMapView({ shops }: { shops: PublicShopLocation[] }) {
  const { containerRef, mapgl, map, failed } = useTwoGisMap(BISHKEK_CENTER, 12)
  const [selected, setSelected] = useState<PublicShopLocation | null>(null)
  const [locating, setLocating] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!mapgl || !map) return
    const markers = shops.map((shop) => {
      const marker = new mapgl.Marker(map, { coordinates: [shop.lng, shop.lat] })
      marker.on("click", () => setSelected(shop))
      return marker
    })
    return () => markers.forEach((marker) => marker.destroy())
  }, [mapgl, map, shops])

  const locate = () => {
    if (!map) return
    if (!("geolocation" in navigator)) {
      setMessage("Браузер не умеет определять местоположение")
      return
    }
    setLocating(true)
    setMessage(null)
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        map.setCenter([coords.longitude, coords.latitude])
        map.setZoom(14)
        setLocating(false)
      },
      () => {
        setMessage("Не удалось определить местоположение. Разрешите доступ к геолокации.")
        setLocating(false)
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    )
  }

  if (failed) {
    return (
      <p className="mt-4 rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
        Карта недоступна
      </p>
    )
  }

  return (
    <div className="relative mt-4 overflow-hidden rounded-2xl border border-border/70 bg-muted/40">
      <div ref={containerRef} className="h-[60vh] min-h-80 w-full sm:h-[28rem]" aria-label="Карта магазинов" />
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="absolute left-3 top-3 gap-1.5 rounded-full shadow-sm"
        disabled={!map || locating}
        onClick={locate}
      >
        <LocateFixed aria-hidden="true" /> {locating ? "Ищем вас…" : "Рядом со мной"}
      </Button>
      {message && (
        <p role="status" className="absolute inset-x-3 top-14 rounded-lg bg-background/95 px-3 py-2 text-xs text-muted-foreground shadow-sm">
          {message}
        </p>
      )}
      {selected && (
        <div className="absolute inset-x-3 bottom-3 rounded-xl border border-border bg-background/95 p-4 shadow-lg backdrop-blur sm:left-auto sm:w-80">
          <button
            type="button"
            aria-label="Закрыть"
            className="absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
            onClick={() => setSelected(null)}
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
          <p className="pr-8 font-serif text-lg leading-tight">{selected.shop_name ?? "Ювелирный магазин"}</p>
          {selected.shop_address && <p className="mt-1 text-xs leading-5 text-muted-foreground">{selected.shop_address}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button asChild size="sm" className="gap-1 rounded-full">
              <Link href={`/store/${encodeURIComponent(selected.shop_id)}`}>
                Открыть витрину <ArrowUpRight aria-hidden="true" />
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline" className="rounded-full">
              <a href={twoGisDirectionsUrl(selected)} target="_blank" rel="noopener noreferrer">Маршрут в 2GIS</a>
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
