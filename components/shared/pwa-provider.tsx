"use client"

import { registerCapacitorBluetoothPolyfill } from "@/lib/capacitor-bluetooth"
import { startNativeConnectivity } from "@/lib/native-connectivity"
import { useEffect } from "react"
import { warmUpLabelEditorOffline } from "@/lib/offline-label-warmup"
import type { Profile } from "@/lib/types"
import { getSavedUserSession, saveUserSession } from "@/lib/local-db/db"
import { updateSyncState } from "@/lib/local-db/sync-store"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { handleStaleDeployment, isUserEditing } from "@/lib/stale-deployment"

export function PwaProvider({ profile }: { profile?: Profile | null }) {
  useEffect(() => {
    // Pre-download the label editor so labels can be edited/printed offline.
    warmUpLabelEditorOffline()
  }, [])

  useEffect(() => {
    registerCapacitorBluetoothPolyfill()
    if (typeof window === "undefined") return
    // Capacitor serves every PWA asset from the IPA. Its custom scheme cannot
    // register a web service worker, and never needs one for offline startup.
    if (process.env.NEXT_PUBLIC_BUILD_TARGET === "native") return startNativeConnectivity()

    const isDev = process.env.NODE_ENV !== "production"

    if (isDev) {
      // В разработке service worker не регистрируется и полностью удаляется вместе
      // с кэшами, иначе dev-сервер отдаёт устаревшие чанки.
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker
          .getRegistrations()
          .then((registrations) => {
            for (const registration of registrations) {
              registration.unregister().catch(() => {})
            }
          })
          .catch(() => {})
      }

      if ("caches" in window) {
        caches
          .keys()
          .then((keys) => {
            for (const key of keys) caches.delete(key).catch(() => {})
          })
          .catch(() => {})
      }
    }

    // Android keeps an installed PWA alive in the background for days, so a
    // check only at cold start misses new versions. Check on every return.
    let registration: ServiceWorkerRegistration | null = null
    let reloadWhenVisible = false
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return
      if (reloadWhenVisible) {
        window.location.reload()
        return
      }
      if (navigator.onLine) registration?.update().catch(() => {})
    }
    // A server action from an old build fails after a deploy: reload instead
    // of showing a cryptic error (errors handled in catch blocks use the same helper).
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      if (handleStaleDeployment(event.reason)) event.preventDefault()
    }
    if (!isDev) {
      document.addEventListener("visibilitychange", onVisibility)
      window.addEventListener("unhandledrejection", onUnhandledRejection)
    }

    if (!isDev && "serviceWorker" in navigator) {
      // updateViaCache: 'none' — сам файл sw.js никогда не берётся из HTTP-кэша,
      // поэтому новая версия приложения подхватывается сразу.
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then((reg) => {
          registration = reg
          reg.update().catch(() => {})

          // Сохраняем кассу для офлайн-запуска, как только worker готов.
          const warm = () => {
            if (navigator.onLine) {
              navigator.serviceWorker.ready
                .then((r) => r.active?.postMessage({ type: "AURA_WARM_SHELLS" }))
                .catch(() => {})
            }
          }
          setTimeout(warm, 4000)

          // Автоматическая проверка каждые 5 минут отключена — версия проверяется
          // только при открытии приложения.

          // Новая версия готова — активируем её без ожидания закрытия всех вкладок.
          reg.addEventListener("updatefound", () => {
            const installing = reg.installing
            if (!installing) return
            installing.addEventListener("statechange", () => {
              if (installing.state === "installed" && navigator.serviceWorker.controller) {
                reg.waiting?.postMessage({ type: "AURA_SKIP_WAITING" })
              }
            })
          })
        })
        .catch((err) => {
          console.warn("ServiceWorker registration failed:", err)
        })
    }

    // Новая версия взяла управление — перезагружаем страницу один раз.
    let reloading = false
    const hadController = "serviceWorker" in navigator && !!navigator.serviceWorker.controller
    const onControllerChange = () => {
      if (reloading || !hadController) return
      reloading = true
      // Новая версия: перезагружаем сами, если это не помешает пользователю.
      if (document.visibilityState === "hidden") {
        reloadWhenVisible = true
        return
      }
      if (!isUserEditing()) {
        window.location.reload()
        return
      }
      toast.info("Доступна новая версия GOLDUCHET", {
        duration: Infinity,
        action: { label: "Обновить", onClick: () => window.location.reload() },
      })
    }
    if (!isDev && "serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("controllerchange", onControllerChange)
    }

    // Приложение могло открыться из офлайн-кэша: показываем, что данные локальные.
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === "AURA_OFFLINE_SHELL") {
        updateSyncState({
          status: "offline",
          isStale: true,
          phaseLabel: "Офлайн-режим (локальные данные)",
        })
      }
    }

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", onSwMessage)
    }

    if (!navigator.onLine) {
      updateSyncState({ status: "offline", isStale: true, phaseLabel: "Офлайн" })
    }

    return () => {
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("unhandledrejection", onUnhandledRejection)
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", onSwMessage)
        navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange)
      }
    }
  }, [])

  // Держим сохранённые токены свежими, чтобы вход по локальной сессии работал и онлайн.
  useEffect(() => {
    let unsub: (() => void) | undefined
    try {
      const supabase = createClient()
      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        if (!session?.user) return
        if (event !== "SIGNED_IN" && event !== "TOKEN_REFRESHED" && event !== "INITIAL_SESSION") return
        getSavedUserSession()
          .then((saved) => {
            if (!saved || saved.userId !== session.user.id) return
            return saveUserSession({
              userId: saved.userId,
              email: saved.email,
              profile: saved.profile,
              shopId: saved.shopId,
              session,
            })
          })
          .catch(() => {})
      })
      unsub = () => data.subscription.unsubscribe()
    } catch {}
    return () => unsub?.()
  }, [])

  useEffect(() => {
    if (!profile) return

    // Локальная сессия для офлайн-запуска хранится в той же базе IndexedDB.
    saveUserSession({
      userId: profile.id,
      email: profile.email || undefined,
      profile,
      shopId: profile.shop_id || undefined,
    }).catch((err) => {
      console.warn("Failed to persist offline session to IndexedDB:", err)
    })
  }, [profile])

  return null
}
