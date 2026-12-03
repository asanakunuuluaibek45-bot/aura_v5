"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { ArrowLeft, Bell, LayoutDashboard, MapPin, Megaphone, ShieldCheck, ShoppingBag, Store, Users } from "lucide-react"
import { getBranchCreationRequestNotificationState } from "@/app/actions/superadmin"
import { cn } from "@/lib/utils"
import { toast } from "sonner"

export function AdminNav({
  initialPendingBranchCount,
  initialLatestPendingRequestId,
}: {
  initialPendingBranchCount: number
  initialLatestPendingRequestId: string | null
}) {
  const pathname = usePathname()
  const router = useRouter()
  const [pendingBranchCount, setPendingBranchCount] = useState(initialPendingBranchCount)
  const pendingBranchCountRef = useRef(initialPendingBranchCount)
  const latestPendingRequestIdRef = useRef(initialLatestPendingRequestId)
  const onOverview = pathname === "/admin"
  const onShops = pathname.startsWith("/admin/shops")
  const onBranchRequests = pathname.startsWith("/admin/branch-requests")
  const onUsers = pathname.startsWith("/admin/users")
  const onAnnouncements = pathname.startsWith("/admin/announcements")
  const onNotifications = pathname.startsWith("/admin/notifications")
  const onMarketplace = pathname.startsWith("/admin/marketplace")

  useEffect(() => {
    let mounted = true
    const refreshBranchRequests = async () => {
      try {
        const nextState = await getBranchCreationRequestNotificationState()
        if (!mounted) return

        const hasNewRequest =
          nextState.pendingCount > pendingBranchCountRef.current ||
          (nextState.pendingCount === pendingBranchCountRef.current &&
            nextState.latestPendingRequestId !== null &&
            nextState.latestPendingRequestId !== latestPendingRequestIdRef.current)
        if (hasNewRequest) {
          toast.info("Поступил новый запрос на открытие филиала", {
            description: "Откройте запросы точек, чтобы принять решение.",
            action: {
              label: "Открыть",
              onClick: () => router.push("/admin/branch-requests"),
            },
          })
        }

        pendingBranchCountRef.current = nextState.pendingCount
        latestPendingRequestIdRef.current = nextState.latestPendingRequestId
        setPendingBranchCount(nextState.pendingCount)
      } catch (error) {
        console.warn("[admin-nav] Не удалось обновить запросы филиалов:", error)
      }
    }

    const interval = window.setInterval(() => {
      void refreshBranchRequests()
    }, 30_000)
    return () => {
      mounted = false
      window.clearInterval(interval)
    }
  }, [router])

  return (
    <aside className="flex shrink-0 flex-col border-b border-border bg-card/40 px-4 py-4 lg:sticky lg:top-0 lg:h-screen lg:w-64 lg:border-b-0 lg:border-r lg:px-5 lg:py-6">
      <Link href="/admin" className="flex items-center gap-3 rounded-xl px-2 py-2">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">GOLDUCHET</span>
          <span className="block truncate text-xs text-muted-foreground">Панель владельца</span>
        </span>
      </Link>

      <nav aria-label="Навигация панели владельца" className="mt-5 flex flex-wrap gap-2 lg:flex-col">
        <Link
          href="/admin"
          aria-current={onOverview ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors",
            onOverview
              ? "bg-primary/10 text-primary"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
          Обзор
        </Link>
        <Link
          href="/admin/shops"
          aria-current={onShops ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors",
            onShops
              ? "bg-primary/10 text-primary"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Store className="h-4 w-4" aria-hidden="true" />
          Магазины
        </Link>
        <Link
          href="/admin/branch-requests"
          aria-current={onBranchRequests ? "page" : undefined}
          aria-label={`Запросы точек${pendingBranchCount > 0 ? `, ожидают решения: ${pendingBranchCount}` : ""}`}
          className={cn(
            "inline-flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors",
            onBranchRequests
              ? "bg-primary/10 text-primary"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <MapPin className="h-4 w-4" aria-hidden="true" />
          <span className="flex-1">Запросы точек</span>
          {pendingBranchCount > 0 && (
            <span className="rounded-full bg-destructive px-2 py-0.5 text-xs font-semibold text-destructive-foreground">
              {pendingBranchCount > 99 ? "99+" : pendingBranchCount}
            </span>
          )}
        </Link>
        <Link
          href="/admin/marketplace"
          aria-current={onMarketplace ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors",
            onMarketplace
              ? "bg-primary/10 text-primary"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <ShoppingBag className="h-4 w-4" aria-hidden="true" />
          Маркетплейс
        </Link>
        <Link
          href="/admin/users"
          aria-current={onUsers ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors",
            onUsers
              ? "bg-primary/10 text-primary"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Users className="h-4 w-4" aria-hidden="true" />
          Пользователи
        </Link>
        <Link
          href="/admin/announcements"
          aria-current={onAnnouncements ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors",
            onAnnouncements
              ? "bg-primary/10 text-primary"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Megaphone className="h-4 w-4" aria-hidden="true" />
          Объявления
        </Link>
        <Link
          href="/admin/notifications"
          aria-current={onNotifications ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors",
            onNotifications
              ? "bg-primary/10 text-primary"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Bell className="h-4 w-4" aria-hidden="true" />
          Уведомления
        </Link>
      </nav>

      <div className="mt-4 lg:mt-auto">
        <Link
          href="/crm"
          className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Вернуться в CRM
        </Link>
      </div>
    </aside>
  )
}
