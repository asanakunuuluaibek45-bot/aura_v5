import { createHash, randomBytes } from "node:crypto"

/** Requests older than this cannot be confirmed or completed. */
export const TELEGRAM_REQUEST_TTL_MS = 10 * 60 * 1000

export function botToken() {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set")
  return token
}

export function botUsername() {
  const username = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME
  if (!username) throw new Error("NEXT_PUBLIC_TELEGRAM_BOT_USERNAME is not set")
  return username
}

/** A deep-link payload: Telegram allows up to 64 characters of [A-Za-z0-9_-]. */
export function newRequestToken() {
  return randomBytes(32).toString("base64url")
}

export function hashRequestToken(token: string) {
  return createHash("sha256").update(token).digest("hex")
}

/**
 * Telegram sends this value back in X-Telegram-Bot-Api-Secret-Token on every
 * webhook call. It is derived from the bot token so no extra secret has to be set.
 */
export function webhookSecret() {
  return createHash("sha256").update(`webhook:${botToken()}`).digest("hex")
}

export async function callTelegram<T = unknown>(method: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`https://api.telegram.org/bot${botToken()}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  })
  const data = (await response.json()) as { ok: boolean; result: T; description?: string }
  if (!data.ok) throw new Error(`Telegram ${method} failed: ${data.description ?? response.status}`)
  return data.result
}

let webhookReadyFor: string | null = null

/** Point the bot's webhook at this deployment once per server instance. */
export async function ensureWebhook(origin: string) {
  const url = `${origin}/api/telegram/webhook`
  if (webhookReadyFor === url) return
  const info = await callTelegram<{ url: string }>("getWebhookInfo", {})
  if (info.url !== url) {
    await callTelegram("setWebhook", {
      url,
      secret_token: webhookSecret(),
      allowed_updates: ["message", "callback_query"],
    })
  }
  webhookReadyFor = url
}
