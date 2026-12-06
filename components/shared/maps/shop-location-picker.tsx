"use client"

import { useEffect, useRef, useState } from "react"
import { MapPin, Search, X } from "lucide-react"
import { Button } from "@/components/shared/ui/button"
import { TWO_GIS_KEY, useTwoGisMap } from "@/components/shared/maps/two-gis"
import {
  BISHKEK_CENTER,
  parseGeocodeResponse,
  toShopLocation,
  twoGisGeocodeUrl,
  type ShopLocation,
} from "@/lib/shop-location"

type Props = {
  /** Typed address used by «Найти по адресу». */
  address: string
  value: ShopLocation | null
  onChange: (value: ShopLocation | null) => void
}

/** Optional shop point under the address field; hidden entirely without a 2GIS key. */
export function ShopLocationPicker(props: Props) {
  if (!TWO_GIS_KEY) return null
  return <PickerMap {...props} />
}

function PickerMap({ address, value, onChange }: Props) {
  const { containerRef, mapgl, map, failed } = useTwoGisMap(value ?? BISHKEK_CENTER, value ? 16 : 12)
  const onChangeRef = useRef(onChange)
  const [searching, setSearching] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    if (!map) return
    const handleClick = (event: { lngLat: number[] }) => {
      const point = toShopLocation(event.lngLat[1], event.lngLat[0])
      if (point) {
        setMessage(null)
        onChangeRef.current(point)
      }
    }
    map.on("click", handleClick)
    return () => {
      map.off("click", handleClick)
    }
  }, [map])

  useEffect(() => {
    if (!mapgl || !map || !value) return
    const marker = new mapgl.Marker(map, { coordinates: [value.lng, value.lat] })
    return () => marker.destroy()
  }, [mapgl, map, value])

  const findByAddress = async () => {
    const query = address.trim()
    if (!query || searching) return
    setSearching(true)
    setMessage(null)
    try {
      const response = await fetch(twoGisGeocodeUrl(query, TWO_GIS_KEY))
      const point = response.ok ? parseGeocodeResponse(await response.json()) : null
      if (!point) {
        setMessage("Адрес не найден на карте. Отметьте магазин вручную.")
        return
      }
      onChange(point)
      map?.setCenter([point.lng, point.lat])
      map?.setZoom(16)
    } catch {
      setMessage("Не удалось связаться с 2GIS. Проверьте интернет или отметьте точку вручную.")
    } finally {
      setSearching(false)
    }
  }

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <MapPin aria-hidden="true" className="h-4 w-4 text-primary" />
          Точка на карте <span className="font-normal text-muted-foreground">(необязательно)</span>
        </span>
        <div className="flex gap-2">
          {value && (
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
              <X aria-hidden="true" /> Убрать
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!address.trim() || searching || !map}
            onClick={findByAddress}
          >
            <Search aria-hidden="true" /> {searching ? "Ищем…" : "Найти по адресу"}
          </Button>
        </div>
      </div>
      {failed ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
          Карта недоступна
        </p>
      ) : (
        <div
          ref={containerRef}
          className="h-56 w-full overflow-hidden rounded-lg border border-border bg-muted/40 sm:h-64"
          aria-label="Карта для выбора точки магазина"
        />
      )}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {message ?? (value ? "Метка поставлена. Нажмите на карту, чтобы переставить её." : "Нажмите на карту, чтобы отметить вход в магазин.")}
      </p>
    </div>
  )
}
