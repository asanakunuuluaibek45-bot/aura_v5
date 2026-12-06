"use client"

import Link from "next/link"
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react"
import { ArrowUpRight, ChevronLeft, ChevronRight, Sparkles } from "lucide-react"
import type { PublicProduct } from "@/app/actions/store"
import { parseMetal } from "@/lib/metal"

type StackLayer = {
  rotate: number
  translateX: number
  translateY: number
  scale: number
  opacity: number
  zIndex: number
}

type DragState = {
  pointerId: number
  cardIndex: number
  startX: number
  startY: number
  deltaX: number
  deltaY: number
  moved: boolean
  lastX: number
  lastTime: number
  velocityX: number
}

const STACK_LAYERS: StackLayer[] = [
  { rotate: -2.5, translateX: 0, translateY: 0, scale: 1, opacity: 1, zIndex: 30 },
  { rotate: 6.5, translateX: 18, translateY: 6, scale: 0.955, opacity: 0.96, zIndex: 20 },
  { rotate: -7.5, translateX: -16, translateY: 12, scale: 0.91, opacity: 0.88, zIndex: 10 },
  { rotate: 9, translateX: 12, translateY: 16, scale: 0.865, opacity: 0.55, zIndex: 5 },
  { rotate: -9, translateX: -8, translateY: 18, scale: 0.83, opacity: 0, zIndex: 1 },
]

const MAX_CARDS = 5
const SWIPE_THRESHOLD = 75
const INTRO_STORAGE_KEY = "golduchet-marketplace-carousel-intro-v1"

function compactMetalLabel(metal: string | null): string | null {
  if (!metal?.trim()) return null
  const parsed = parseMetal(metal)
  return [parsed.base, parsed.purity].filter(Boolean).join(" ")
}

type HeroProductCarouselProps = {
  products: PublicProduct[]
  featuredImageUrl: string | null
  featuredProductId: string | null
  featuredPhotoIndex: number
}

export function HeroProductCarousel({
  products,
  featuredImageUrl,
  featuredProductId,
  featuredPhotoIndex,
}: HeroProductCarouselProps) {
  const items = products.slice(0, MAX_CARDS)
  const [activeIndex, setActiveIndex] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const [showSwipeHint, setShowSwipeHint] = useState(true)
  const [hintOffset, setHintOffset] = useState(0)
  const activeIndexRef = useRef(0)
  const dragRef = useRef<DragState | null>(null)
  const dragFrameRef = useRef<number | null>(null)
  const carouselRef = useRef<HTMLDivElement>(null)
  const suppressClickRef = useRef(false)
  const interactionStartedRef = useRef(false)
  const introTimersRef = useRef<number[]>([])

  const setActiveCard = useCallback((index: number) => {
    if (items.length === 0) {
      activeIndexRef.current = 0
      setActiveIndex(0)
      return
    }
    const normalized = ((index % items.length) + items.length) % items.length
    activeIndexRef.current = normalized
    setActiveIndex(normalized)
  }, [items.length])

  const markInteracted = useCallback(() => {
    if (!interactionStartedRef.current) {
      interactionStartedRef.current = true
      introTimersRef.current.forEach((timer) => window.clearTimeout(timer))
      introTimersRef.current = []
      try {
        window.localStorage.setItem(INTRO_STORAGE_KEY, "1")
      } catch {
        // Storage may be disabled; interaction still stops the motion on this page.
      }
    }
    setHintOffset(0)
    setShowSwipeHint(false)
  }, [])

  const applyStackPositions = useCallback((drag: DragState | null = null) => {
    const total = items.length
    const cards = carouselRef.current?.querySelectorAll<HTMLElement>("[data-carousel-card]")
    if (!cards || total === 0) return

    cards.forEach((card) => {
      const cardIndex = Number(card.dataset.cardIndex)
      if (!Number.isInteger(cardIndex)) return
      const depth = (cardIndex - activeIndexRef.current + total) % total
      const layer = STACK_LAYERS[Math.min(depth, STACK_LAYERS.length - 1)]
      const pill = card.querySelector<HTMLElement>("[data-carousel-cta]")
      const isFrontCard = depth === 0

      card.dataset.active = isFrontCard ? "true" : "false"
      card.style.zIndex = String(layer.zIndex)

      if (drag && isFrontCard) {
        const dynamicRotate = layer.rotate + drag.deltaX * 0.045
        const tx = layer.translateX + drag.deltaX
        const ty = layer.translateY + drag.deltaY * 0.25
        card.style.transform = "translate3d(" + tx + "px, " + ty + "px, 0) rotate(" + dynamicRotate + "deg) scale(" + layer.scale + ")"
        card.style.opacity = String(layer.opacity)
        if (pill) {
          pill.style.opacity = "1"
          pill.style.transform = "translate3d(" + (-drag.deltaX * 0.06) + "px, 0, 0) rotate(" + (-dynamicRotate * 0.35) + "deg)"
        }
      } else if (drag) {
        const dragProgress = Math.min(Math.abs(drag.deltaX) / 160, 1)
        const nextLayer = STACK_LAYERS[Math.max(depth - 1, 0)]
        const rotate = layer.rotate + (nextLayer.rotate - layer.rotate) * dragProgress
        const x = layer.translateX + (nextLayer.translateX - layer.translateX) * dragProgress
        const y = layer.translateY + (nextLayer.translateY - layer.translateY) * dragProgress
        const scale = layer.scale + (nextLayer.scale - layer.scale) * dragProgress
        const opacity = layer.opacity + (nextLayer.opacity - layer.opacity) * dragProgress
        card.style.transform = "translate3d(" + x + "px, " + y + "px, 0) rotate(" + rotate + "deg) scale(" + scale + ")"
        card.style.opacity = String(opacity)
        if (pill) {
          pill.style.opacity = depth === 1 && dragProgress > 0.65 ? String((dragProgress - 0.65) / 0.35) : "0"
          pill.style.transform = "translate3d(0, 0, 0) rotate(0deg)"
        }
      } else {
        const nudge = depth === 1 ? hintOffset : 0
        card.style.transform = "translate3d(" + (layer.translateX + nudge) + "px, " + layer.translateY + "px, 0) rotate(" + layer.rotate + "deg) scale(" + layer.scale + ")"
        card.style.opacity = String(layer.opacity)
        if (pill) {
          pill.style.opacity = isFrontCard ? "1" : "0"
          pill.style.transform = "translate3d(0, 0, 0) rotate(0deg)"
        }
      }
    })
  }, [hintOffset, items.length])

  useEffect(() => {
    if (items.length === 0 || activeIndexRef.current >= items.length) {
      setActiveCard(0)
    }
  }, [items.length, setActiveCard])

  useEffect(() => {
    if (items.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    let introSeen = false
    try {
      introSeen = window.localStorage.getItem(INTRO_STORAGE_KEY) === "1"
    } catch {
      // Continue with the first-visit intro if storage is unavailable.
    }

    introTimersRef.current = []
    const schedule = (callback: () => void, delay: number) => {
      const timer = window.setTimeout(callback, delay)
      introTimersRef.current.push(timer)
    }
    const scheduleNudge = (delay: number) => {
      schedule(() => {
        if (interactionStartedRef.current) return
        setHintOffset(-5)
        schedule(() => setHintOffset(4), 150)
        schedule(() => setHintOffset(-2), 300)
        schedule(() => setHintOffset(0), 450)
      }, delay)
    }

    if (!introSeen) {
      schedule(() => {
        if (interactionStartedRef.current) return
        try {
          window.localStorage.setItem(INTRO_STORAGE_KEY, "1")
        } catch {
          // The intro remains limited to this page mount if storage is unavailable.
        }
        setActiveCard(activeIndexRef.current + 1)
      }, 1100)
      scheduleNudge(2100)
    } else {
      scheduleNudge(1350)
    }

    return () => {
      introTimersRef.current.forEach((timer) => window.clearTimeout(timer))
      introTimersRef.current = []
    }
  }, [items.length, setActiveCard])

  useEffect(() => {
    function queueDragFrame() {
      if (dragFrameRef.current !== null) return
      dragFrameRef.current = window.requestAnimationFrame(() => {
        dragFrameRef.current = null
        const drag = dragRef.current
        if (drag) applyStackPositions(drag)
      })
    }

    function handlePointerMove(event: PointerEvent) {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return

      drag.deltaX = event.clientX - drag.startX
      drag.deltaY = event.clientY - drag.startY
      const deltaTime = Math.max(event.timeStamp - drag.lastTime, 1)
      drag.velocityX = (event.clientX - drag.lastX) / deltaTime
      drag.lastX = event.clientX
      drag.lastTime = event.timeStamp
      if (Math.abs(drag.deltaX) > 6 || Math.abs(drag.deltaY) > 6) drag.moved = true

      if (event.pointerType === "mouse" || Math.abs(drag.deltaX) > Math.abs(drag.deltaY) * 1.15) {
        queueDragFrame()
      }
    }

    function finishPointer(event: PointerEvent) {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return

      if (dragFrameRef.current !== null) {
        window.cancelAnimationFrame(dragFrameRef.current)
        dragFrameRef.current = null
      }
      applyStackPositions(drag)
      dragRef.current = null
      setIsDragging(false)
      suppressClickRef.current = drag.moved
      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 300)

      const horizontal = Math.abs(drag.deltaX) > Math.abs(drag.deltaY)
      const distanceSwipe = Math.abs(drag.deltaX) >= SWIPE_THRESHOLD
      const quickFlick = Math.abs(drag.deltaX) >= 28 && Math.abs(drag.velocityX) >= 0.45
      if (drag.moved && horizontal && (distanceSwipe || quickFlick)) {
        const direction = Math.abs(drag.deltaX) >= 8 ? Math.sign(drag.deltaX) : Math.sign(drag.velocityX)
        setActiveCard(drag.cardIndex + (direction < 0 ? 1 : -1))
      }

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => applyStackPositions())
      })
    }

    window.addEventListener("pointermove", handlePointerMove)
    window.addEventListener("pointerup", finishPointer)
    window.addEventListener("pointercancel", finishPointer)
    return () => {
      window.removeEventListener("pointermove", handlePointerMove)
      window.removeEventListener("pointerup", finishPointer)
      window.removeEventListener("pointercancel", finishPointer)
      if (dragFrameRef.current !== null) window.cancelAnimationFrame(dragFrameRef.current)
    }
  }, [applyStackPositions, setActiveCard])

  function startPointer(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return
    const target = event.target
    if (!(target instanceof Element) || target.closest("[data-carousel-control]")) return
    const card = target.closest<HTMLElement>("[data-carousel-card]")
    if (!card) return
    const cardIndex = Number(card.dataset.cardIndex)
    if (!Number.isInteger(cardIndex) || cardIndex < 0 || cardIndex >= items.length) return

    markInteracted()
    if (cardIndex !== activeIndexRef.current) {
      suppressClickRef.current = true
      setActiveCard(cardIndex)
      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 300)
      return
    }

    setIsDragging(true)
    suppressClickRef.current = false
    dragRef.current = {
      pointerId: event.pointerId,
      cardIndex,
      startX: event.clientX,
      startY: event.clientY,
      deltaX: 0,
      deltaY: 0,
      moved: false,
      lastX: event.clientX,
      lastTime: event.timeStamp,
      velocityX: 0,
    }
  }

  function handleCardClick(event: ReactMouseEvent<HTMLAnchorElement>) {
    markInteracted()
    if (!suppressClickRef.current) return
    event.preventDefault()
    suppressClickRef.current = false
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (items.length < 2) return
    if (event.key === "ArrowRight") {
      event.preventDefault()
      markInteracted()
      setActiveCard(activeIndex + 1)
    } else if (event.key === "ArrowLeft") {
      event.preventDefault()
      markInteracted()
      setActiveCard(activeIndex - 1)
    }
  }

  if (items.length === 0) {
    return (
      <div className="relative flex min-h-[20rem] items-center justify-center overflow-hidden rounded-[2rem] border border-border/70 bg-card p-6 text-center shadow-2xl shadow-primary/10 sm:min-h-[27.5rem] sm:p-7">
        {featuredImageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={featuredImageUrl} alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-20 blur-2xl" />
        )}
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-br from-primary/15 via-background/75 to-background" />
        <div className="relative max-w-xs rounded-[1.75rem] border border-border/70 bg-background/80 p-7 shadow-xl backdrop-blur-xl">
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full border border-primary/20 bg-primary/10 text-primary">
            <span className="font-serif text-3xl">Au</span>
          </div>
          <Sparkles aria-hidden="true" className="mx-auto mt-4 h-5 w-5 text-primary" />
          <p className="mt-3 font-serif text-xl">Украшения скоро появятся</p>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">Открытые магазины добавят изделия в каталог — они появятся здесь.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="relative overflow-visible rounded-[2rem] p-1">
      {featuredImageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={featuredImageUrl} alt="" aria-hidden="true" className="pointer-events-none absolute -inset-4 h-[calc(100%+2rem)] w-[calc(100%+2rem)] scale-110 rounded-[2.5rem] object-cover opacity-20 blur-2xl" />
      )}
      <div aria-hidden="true" className="pointer-events-none absolute -inset-3 rounded-[2.5rem] bg-gradient-to-br from-primary/10 via-muted/30 to-background blur-xl" />

      <div
        ref={carouselRef}
        role="region"
        aria-label="Карусель ювелирных изделий"
        tabIndex={0}
        onPointerDown={startPointer}
        onKeyDown={handleKeyDown}
        onFocus={markInteracted}
        className="relative mx-auto h-[20rem] w-full max-w-[470px] select-none touch-pan-y focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-[27.5rem]"
        style={{ perspective: "1200px" }}
      >
        {items.map((product, index) => {
          const depth = (index - activeIndex + items.length) % items.length
          const layer = STACK_LAYERS[Math.min(depth, STACK_LAYERS.length - 1)]
          const stackNudge = depth === 1 ? hintOffset : 0
          const chosenPhoto = product.id === featuredProductId ? product.images?.[featuredPhotoIndex] : null
          const image = chosenPhoto?.trim() || product.images?.find((photo) => photo.trim()) || product.image_url
          const metalLabel = compactMetalLabel(product.metal)
          const shopKey = product.sku?.trim() ? product.shop_seq_id ?? product.shop_id : product.shop_id
          const article = product.sku?.trim().toUpperCase() || product.id
          const href = "/store/" + encodeURIComponent(String(shopKey)) + "/" + encodeURIComponent(article)

          return (
            <Link
              key={product.id}
              href={href}
              data-carousel-card="true"
              data-card-index={index}
              data-active={depth === 0 ? "true" : "false"}
              aria-label={"Открыть «" + product.name + "» в магазине " + (product.shop_name ?? "Ювелирный магазин")}
              onClick={handleCardClick}
              className={"group absolute bottom-6 left-4 right-4 top-3 block cursor-grab rounded-[30px] bg-card p-2 shadow-[0_20px_45px_-12px_rgba(24,28,56,0.16),0_6px_16px_-4px_rgba(24,28,56,0.08)] outline-none ring-primary/50 active:cursor-grabbing focus-visible:ring-2 " + (isDragging ? "transition-none" : "transition-[transform,opacity,box-shadow] duration-[520ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none")}
              style={{
                transform: "translate3d(" + (layer.translateX + stackNudge) + "px, " + layer.translateY + "px, 0) rotate(" + layer.rotate + "deg) scale(" + layer.scale + ")",
                opacity: layer.opacity,
                zIndex: layer.zIndex,
                touchAction: "pan-y",
                transformStyle: "preserve-3d",
                willChange: "transform",
                pointerEvents: depth >= 4 ? "none" : "auto",
              }}
            >
              <div className="relative h-full w-full overflow-hidden rounded-[23px] bg-muted">
                {image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={image}
                    alt={product.name}
                    loading={depth < 2 ? "eager" : "lazy"}
                    decoding="async"
                    draggable={false}
                    className="absolute inset-0 h-full w-full select-none object-cover transition-transform duration-700 group-hover:scale-[1.035]"
                  />
                ) : (
                  <div className="absolute inset-0 flex items-center justify-center bg-[linear-gradient(145deg,#e9dfca,#c6b397_52%,#71614c)] text-white">
                    <div className="flex h-28 w-28 items-center justify-center rounded-full border border-white/50 bg-white/15 shadow-xl backdrop-blur-sm">
                      <Sparkles aria-hidden="true" className="h-12 w-12" />
                    </div>
                  </div>
                )}
                <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/5 to-black/10" />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-start p-5 pb-12 sm:p-7 sm:pb-14">
                  <span className="mb-2 inline-block max-w-[90%] truncate rounded-full border border-white/20 bg-black/45 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.09em] text-white/95 backdrop-blur-md sm:text-[11px]">
                    {product.shop_name ?? "Ювелирный магазин"}
                  </span>
                  <h2 className="line-clamp-2 font-serif text-[28px] font-medium leading-tight tracking-tight text-white drop-shadow-sm sm:text-[34px]">
                    {product.name}
                  </h2>
                  {metalLabel && (
                    <p className="mt-1.5 flex items-center gap-1.5 text-sm font-medium text-white/90 drop-shadow-sm">
                      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.8)]" />
                      {metalLabel}
                    </p>
                  )}
                </div>
              </div>
              <div
                data-carousel-cta="true"
                style={{ opacity: depth === 0 ? 1 : 0, transform: "translate3d(0, 0, 0) rotate(0deg)" }}
                className="pointer-events-none absolute -bottom-3 -left-3 z-40 flex max-w-[calc(100%-1rem)] min-w-0 items-center gap-1.5 rounded-full border border-border/70 bg-card/95 px-3 py-2.5 text-card-foreground shadow-[0_14px_32px_-6px_rgba(24,28,56,0.14),0_4px_10px_-2px_rgba(24,28,56,0.06)] backdrop-blur transition-[transform,opacity] duration-[450ms] ease-[cubic-bezier(0.22,1,0.36,1)] sm:gap-2 sm:px-5 sm:py-3">
                <span className="min-w-0 break-words text-center text-[clamp(0.5rem,2.4vw,0.625rem)] font-bold uppercase leading-tight tracking-[0.06em]">СМОТРЕТЬ ИЗДЕЛИЕ · В НАЛИЧИИ</span>
                <ArrowUpRight aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
              </div>
            </Link>
          )
        })}
      </div>

      <div className="relative z-20 mt-4 flex items-center justify-center gap-4">
        <button
          type="button"
          data-carousel-control="true"
          aria-label="Предыдущее изделие"
          onClick={() => { markInteracted(); setActiveCard(activeIndex - 1) }}
          disabled={items.length < 2}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition hover:border-primary/40 hover:text-primary active:scale-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeft aria-hidden="true" className="h-4 w-4" />
        </button>
        <div className="flex items-center gap-2" role="group" aria-label="Выбрать изделие">
          {items.map((product, index) => (
            <button
              key={product.id}
              type="button"
              data-carousel-control="true"
              aria-label={"Показать изделие " + (index + 1) + " из " + items.length}
              aria-pressed={activeIndex === index}
              onClick={() => { markInteracted(); setActiveCard(index) }}
              className={"h-2 rounded-full transition-all duration-300 " + (index === activeIndex ? "w-[22px] bg-primary" : "w-[7px] bg-border hover:bg-primary/50")}
            />
          ))}
        </div>
        <button
          type="button"
          data-carousel-control="true"
          aria-label="Следующее изделие"
          onClick={() => { markInteracted(); setActiveCard(activeIndex + 1) }}
          disabled={items.length < 2}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition hover:border-primary/40 hover:text-primary active:scale-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronRight aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>

      {items.length > 1 && showSwipeHint && (
        <p className="relative z-20 mt-2.5 flex items-center justify-center gap-1.5 text-[11px] tracking-wide text-muted-foreground opacity-75 transition-opacity duration-300">
          <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M18 11V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v0" />
            <path d="M14 10V4a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v2" />
            <path d="M10 10.5V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v8" />
            <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
          </svg>
          Перетащите или смахните, чтобы листать
        </p>
      )}
    </div>
  )
}
