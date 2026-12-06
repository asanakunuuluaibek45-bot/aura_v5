"use client"

import { useEffect, useRef, useState } from "react"
import type { ShopLocation } from "@/lib/shop-location"

/** Public 2GIS key; without it every map UI stays hidden. */
export const TWO_GIS_KEY = process.env.NEXT_PUBLIC_2GIS_KEY?.trim() ?? ""

export type Mapgl = Awaited<ReturnType<typeof import("@2gis/mapgl").load>>
export type MapglMap = InstanceType<Mapgl["Map"]>

let mapglPromise: Promise<Mapgl> | null = null

/** Loads the MapGL script once, in the browser only (the npm package is just a loader). */
function loadMapgl(): Promise<Mapgl> {
  mapglPromise ??= import("@2gis/mapgl")
    .then(({ load }) => load())
    .catch((error: unknown) => {
      mapglPromise = null
      throw error
    })
  return mapglPromise
}

/** Creates a 2GIS map in the returned container once; the initial view is read on mount only. */
export function useTwoGisMap(center: ShopLocation, zoom: number) {
  const containerRef = useRef<HTMLDivElement>(null)
  const initialView = useRef({ center, zoom })
  const [ready, setReady] = useState<{ mapgl: Mapgl; map: MapglMap } | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!TWO_GIS_KEY) return
    let cancelled = false
    let map: MapglMap | null = null
    loadMapgl()
      .then((mapgl) => {
        const container = containerRef.current
        if (cancelled || !container) return
        const view = initialView.current
        map = new mapgl.Map(container, {
          key: TWO_GIS_KEY,
          center: [view.center.lng, view.center.lat],
          zoom: view.zoom,
        })
        setReady({ mapgl, map })
      })
      .catch((error: unknown) => {
        console.warn("[2gis] map unavailable:", error)
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
      // Markers are removed in effects that clean up after this one; destroy the map last.
      const created = map
      if (created) setTimeout(() => created.destroy(), 0)
      setReady(null)
    }
  }, [])

  return { containerRef, mapgl: ready?.mapgl ?? null, map: ready?.map ?? null, failed }
}
