"use client"

import { useEffect } from "react"
import { MapPin, Navigation } from "lucide-react"
import { Button } from "@/components/shared/ui/button"
import { TWO_GIS_KEY, useTwoGisMap } from "@/components/shared/maps/two-gis"
import { twoGisDirectionsUrl, type ShopLocation } from "@/lib/shop-location"

/** Shop address with a small 2GIS map (only with a key) and a route link. */
export function StoreLocationMap({ location, address }: { location: ShopLocation; address: string | null }) {
  return (
    <div className="mt-6 grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {address && (
          <p className="flex min-w-0 items-start gap-1.5 text-sm text-muted-foreground">
            <MapPin aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <span className="min-w-0">{address}</span>
          </p>
        )}
        <Button asChild size="sm" variant="outline" className="gap-1.5 rounded-full bg-background/70">
          <a href={twoGisDirectionsUrl(location)} target="_blank" rel="noopener noreferrer">
            <Navigation aria-hidden="true" /> Маршрут в 2GIS
          </a>
        </Button>
      </div>
      {TWO_GIS_KEY && <StoreMap location={location} />}
    </div>
  )
}

function StoreMap({ location }: { location: ShopLocation }) {
  const { containerRef, mapgl, map, failed } = useTwoGisMap(location, 16)

  useEffect(() => {
    if (!mapgl || !map) return
    const marker = new mapgl.Marker(map, { coordinates: [location.lng, location.lat] })
    return () => marker.destroy()
  }, [mapgl, map, location])

  if (failed) return <p className="text-xs text-muted-foreground">Карта недоступна</p>
  return (
    <div
      ref={containerRef}
      className="h-48 w-full overflow-hidden rounded-2xl border border-border/70 bg-muted/40 sm:h-56"
      aria-label="Магазин на карте"
    />
  )
}
