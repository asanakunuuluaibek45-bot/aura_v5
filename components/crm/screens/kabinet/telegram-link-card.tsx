"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Send } from "lucide-react"
import { Button } from "@/components/shared/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/shared/ui/card"
import { createClient } from "@/lib/supabase/client"
import { TELEGRAM_STATUS_MESSAGES, TelegramLoginButton } from "@/components/shared/auth/telegram-login-button"

type Link = { telegram_username: string | null } | null

/** Link the signed-in account to Telegram, so it can sign in and get bot notifications. */
export function TelegramLinkCard({ userId }: { userId: string }) {
  const [link, setLink] = useState<Link | undefined>(undefined)
  const [isRemoving, setIsRemoving] = useState(false)

  useEffect(() => {
    const status = new URLSearchParams(window.location.search).get("telegram")
    const message = status ? TELEGRAM_STATUS_MESSAGES[status] : undefined
    if (message) {
      if (status === "linked") toast.success(message)
      else toast.error(message)
      const url = new URL(window.location.href)
      url.searchParams.delete("telegram")
      window.history.replaceState(null, "", url)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    createClient()
      .from("telegram_links")
      .select("telegram_username")
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!cancelled) setLink(error ? null : data)
      })
    return () => {
      cancelled = true
    }
  }, [userId])

  const unlink = async () => {
    setIsRemoving(true)
    const { error } = await createClient().from("telegram_links").delete().eq("user_id", userId)
    setIsRemoving(false)
    if (error) {
      toast.error("Не удалось отвязать Telegram. Проверьте интернет.")
      return
    }
    setLink(null)
    toast.success("Telegram отвязан")
  }

  if (!process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || link === undefined) return null

  return (
    <Card className="min-w-0">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Send className="h-4 w-4 text-primary" aria-hidden="true" />
          Telegram
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {link ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm">
              Привязан{link.telegram_username ? ` (@${link.telegram_username})` : ""}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={unlink} disabled={isRemoving}>
              {isRemoving ? "Отвязываем..." : "Отвязать"}
            </Button>
          </div>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Привяжите Telegram, чтобы входить без пароля и получать уведомления от бота.
            </p>
            <TelegramLoginButton authPath="/auth/telegram/link" />
          </>
        )}
      </CardContent>
    </Card>
  )
}
