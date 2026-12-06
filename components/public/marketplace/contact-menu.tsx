"use client"

import {
  ContactRound,
  AtSign,
  ChevronDown,
  Mail,
  MessageCircle,
  Phone,
  Send,
} from "lucide-react"
import { Button } from "@/components/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/shared/ui/dropdown-menu"
import { MARKETPLACE_CONTACTS } from "@/lib/marketplace-contacts"

const contactItems = [
  {
    label: "WhatsApp",
    detail: "Написать сообщение",
    href: MARKETPLACE_CONTACTS.whatsappHref,
    icon: MessageCircle,
    external: true,
  },
  {
    label: "Позвонить",
    detail: MARKETPLACE_CONTACTS.phoneDisplay,
    href: MARKETPLACE_CONTACTS.phoneHref,
    icon: Phone,
    external: false,
  },
  {
    label: "Telegram",
    detail: MARKETPLACE_CONTACTS.phoneDisplay,
    href: MARKETPLACE_CONTACTS.telegramHref,
    icon: Send,
    external: true,
  },
  {
    label: "Instagram",
    detail: MARKETPLACE_CONTACTS.instagramHandle,
    href: MARKETPLACE_CONTACTS.instagramHref,
    icon: AtSign,
    external: true,
  },
  {
    label: "Электронная почта",
    detail: MARKETPLACE_CONTACTS.email,
    href: MARKETPLACE_CONTACTS.emailHref,
    icon: Mail,
    external: false,
  },
] as const

export function MarketplaceContactMenu({ fullWidth = false }: { fullWidth?: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Связаться с GOLDUCHET"
          className={fullWidth
            ? "h-11 w-full justify-between rounded-xl border-primary/20 bg-primary/5 px-4 text-primary hover:bg-primary/10"
            : "h-11 gap-2 rounded-full bg-background/80 px-4"}
        >
          <span className="inline-flex items-center gap-2">
            <ContactRound aria-hidden="true" className="h-4 w-4" />
            <span>Связаться</span>
          </span>
          <ChevronDown aria-hidden="true" className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={fullWidth ? "start" : "end"}
        className="p-2 duration-300 ease-out data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-top-2 motion-reduce:transition-none"
        style={{ width: fullWidth ? "min(28rem, calc(100vw - 1.5rem))" : "min(19rem, calc(100vw - 1.5rem))" }}
      >
        <DropdownMenuLabel className="px-3 py-2">
          <span className="block text-sm font-semibold text-foreground">Связаться с нами</span>
          <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
            Выберите удобный способ
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {contactItems.map(({ label, detail, href, icon: Icon, external }) => (
          <DropdownMenuItem
            key={label}
            render={
              <a
                href={href}
                target={external ? "_blank" : undefined}
                rel={external ? "noopener noreferrer" : undefined}
              />
            }
            className="min-h-12 gap-3 rounded-xl px-3 py-2"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Icon aria-hidden="true" className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium">{label}</span>
              <span className="block truncate text-xs text-muted-foreground">{detail}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
