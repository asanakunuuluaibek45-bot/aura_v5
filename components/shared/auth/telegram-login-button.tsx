"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Capacitor } from "@capacitor/core"
import { Send } from "lucide-react"
import { Button } from "@/components/shared/ui/button"

const POLL_INTERVAL_MS = 2000

export const TELEGRAM_STATUS_MESSAGES: Record<string, string> = {
  linked: "Telegram привязан. Теперь можно входить через Telegram.",
  taken: "Этот Telegram уже привязан к другому аккаунту.",
  expired: "Время на подтверждение вышло. Нажмите кнопку ещё раз.",
  error: "Не удалось выполнить вход через Telegram. Попробуйте позже.",
}

type Request = { token: string; code: string; url: string }

/**
 * Sign in (or link) through the bot: the server issues a one-time token, the
 * user opens t.me/<bot>?start=<token>, presses Start and "Подтвердить", and this
 * page, polling meanwhile, finishes the sign-in.
 */
export function TelegramLoginButton({
  purpose,
  label = "Войти через Telegram",
  onResult,
}: {
  purpose: "login" | "link"
  label?: string
  onResult?: (status: string) => void
}) {
  const [isNative, setIsNative] = useState<boolean | null>(null)
  const [request, setRequest] = useState<Request | null>(null)
  const [isStarting, setIsStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pollingRef = useRef(false)

  useEffect(() => {
    setIsNative(Capacitor.isNativePlatform())
  }, [])

  const finish = useCallback((status: string, redirect?: string) => {
    setRequest(null)
    if (status === "ok" && redirect) {
      window.location.assign(redirect)
      return
    }
    if (onResult) onResult(status)
    else setError(TELEGRAM_STATUS_MESSAGES[status] ?? TELEGRAM_STATUS_MESSAGES.error)
  }, [onResult])

  const poll = useCallback(async (token: string) => {
    if (pollingRef.current) return
    pollingRef.current = true
    try {
      const response = await fetch("/api/telegram/poll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      })
      const data = (await response.json()) as { status: string; redirect?: string }
      if (data.status !== "pending") finish(data.status, data.redirect)
    } catch {
      // Offline for a moment while switching to Telegram: the next tick retries.
    } finally {
      pollingRef.current = false
    }
  }, [finish])

  useEffect(() => {
    if (!request) return
    const timer = window.setInterval(() => void poll(request.token), POLL_INTERVAL_MS)
    // Mobile browsers pause timers in the background; check at once on return.
    const onVisible = () => {
      if (document.visibilityState === "visible") void poll(request.token)
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [request, poll])

  const start = async () => {
    setError(null)
    setIsStarting(true)
    try {
      const response = await fetch("/api/telegram/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purpose }),
      })
      if (!response.ok) throw new Error(`start failed: ${response.status}`)
      const next = (await response.json()) as Request
      setRequest(next)
      // May be blocked as a pop-up after the await; the link below always works.
      window.open(next.url, "_blank", "noopener")
    } catch (startError) {
      console.error("Telegram start error:", startError)
      setError(TELEGRAM_STATUS_MESSAGES.error)
    } finally {
      setIsStarting(false)
    }
  }

  if (!process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || isNative === null) return null
  if (isNative) {
    return <p className="text-center text-xs text-muted-foreground">Вход через Telegram доступен в веб-версии.</p>
  }

  if (request) {
    return (
      <div className="space-y-2 text-center">
        <Button asChild className="w-full gap-2 bg-[#229ED9] text-white hover:bg-[#1c8cc2]">
          <a href={request.url} target="_blank" rel="noopener noreferrer">
            <Send className="h-4 w-4" aria-hidden="true" />
            Открыть Telegram
          </a>
        </Button>
        <p className="text-sm" aria-live="polite">
          Код: <span className="font-mono text-lg font-semibold tracking-widest">{request.code}</span>
        </p>
        <p className="text-xs text-muted-foreground">
          В боте нажмите «Start», проверьте, что код совпадает, и нажмите «Подтвердить». Эта страница продолжит сама.
        </p>
        <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setRequest(null)}>
          Отмена
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <Button
        type="button"
        className="w-full gap-2 bg-[#229ED9] text-white hover:bg-[#1c8cc2]"
        onClick={start}
        disabled={isStarting}
      >
        <Send className="h-4 w-4" aria-hidden="true" />
        {isStarting ? "Открываем Telegram..." : label}
      </Button>
      {error && <p role="alert" className="text-center text-sm text-destructive">{error}</p>}
    </div>
  )
}
