import Link from "next/link"
import { ArrowLeft, MessageCircle } from "lucide-react"
import { GoldUchetLogo } from "@/components/shared/brand/golduchet-logo"
import { ThemeToggle } from "@/components/shared/theme-toggle"
import { MarketplaceContactMenu } from "@/components/public/marketplace/contact-menu"
import { Button } from "@/components/shared/ui/button"
import { MARKETPLACE_CONTACTS } from "@/lib/marketplace-contacts"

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
          <a
            href={MARKETPLACE_CONTACTS.whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Написать в WhatsApp"
            className="inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-full bg-[#25D366] px-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#1fb95a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25D366] focus-visible:ring-offset-2 active:scale-[0.98] max-[379px]:px-0"
          >
            <MessageCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span className="hidden min-[380px]:inline">WhatsApp</span>
          </a>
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
