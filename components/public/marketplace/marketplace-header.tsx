import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { GoldUchetLogo } from "@/components/shared/brand/golduchet-logo"
import { ThemeToggle } from "@/components/shared/theme-toggle"
import { MarketplaceContactMenu } from "@/components/public/marketplace/contact-menu"
import { Button } from "@/components/shared/ui/button"

export function MarketplaceHeader({
  backHref,
  backLabel = "Назад",
  showLogin = false,
}: {
  backHref?: string
  backLabel?: string
  showLogin?: boolean
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/90 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-3 sm:h-16 sm:gap-4 sm:px-8">
        <Link href="/" aria-label="GOLDUCHET — маркетплейс" className="block w-[5.5rem] shrink-0 sm:w-28">
          <GoldUchetLogo className="block w-full" />
        </Link>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <MarketplaceContactMenu />
          <ThemeToggle className="h-11 w-11 rounded-full bg-background/80" />
          {showLogin && (
            <Button asChild variant="outline" size="sm" className="h-10 rounded-full px-3 sm:px-4">
              <Link href="/auth/login">Войти</Link>
            </Button>
          )}
          {backHref && (
            <Link
              href={backHref}
              aria-label={backLabel}
              title={backLabel}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-background/80 text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            </Link>
          )}
        </div>
      </div>
    </header>
  )
}
