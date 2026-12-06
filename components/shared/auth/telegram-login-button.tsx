"use client"

import { useEffect, useRef, useState } from "react"
import { Capacitor } from "@capacitor/core"

const BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME

/**
 * Official Telegram Login Widget. Telegram redirects to `authPath` with signed
 * user data; the server route checks the signature with the bot token.
 * `request-access=write` lets the bot message the user later (notifications).
 */
export function TelegramLoginButton({ authPath }: { authPath: "/auth/telegram" | "/auth/telegram/link" }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [isNative, setIsNative] = useState<boolean | null>(null)

  useEffect(() => {
    setIsNative(Capacitor.isNativePlatform())
  }, [])

  useEffect(() => {
    const container = containerRef.current
    if (!container || isNative !== false || !BOT_USERNAME) return
    const script = document.createElement("script")
    script.src = "https://telegram.org/js/telegram-widget.js?22"
    script.async = true
    script.setAttribute("data-telegram-login", BOT_USERNAME)
    script.setAttribute("data-size", "large")
    script.setAttribute("data-radius", "8")
    script.setAttribute("data-lang", "ru")
    script.setAttribute("data-request-access", "write")
    script.setAttribute("data-auth-url", new URL(authPath, window.location.origin).toString())
    container.replaceChildren(script)
    return () => container.replaceChildren()
  }, [authPath, isNative])

  if (!BOT_USERNAME || isNative === null) return null
  if (isNative) {
    return <p className="text-center text-xs text-muted-foreground">Вход через Telegram доступен в веб-версии.</p>
  }
  return <div ref={containerRef} className="flex min-h-10 justify-center" />
}

export const TELEGRAM_STATUS_MESSAGES: Record<string, string> = {
  linked: "Telegram привязан. Теперь можно входить через Telegram.",
  not_linked: "Этот Telegram не привязан к аккаунту. Войдите через Google или email и привяжите Telegram в кабинете.",
  taken: "Этот Telegram уже привязан к другому аккаунту.",
  expired: "Подтверждение Telegram устарело. Попробуйте ещё раз.",
  invalid: "Не удалось проверить данные Telegram. Попробуйте ещё раз.",
  error: "Не удалось выполнить вход через Telegram. Попробуйте позже.",
}
