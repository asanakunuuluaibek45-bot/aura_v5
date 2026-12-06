import { createHash, randomBytes, randomInt } from "node:crypto"

/** A request must be confirmed in the bot within this time... */
export const TELEGRAM_REQUEST_TTL_MS = 10 * 60 * 1000
/** ...and a confirmed one picked up by the page within this time (backgrounded tabs). */
export const TELEGRAM_COMPLETE_TTL_MS = 15 * 60 * 1000

export const TELEGRAM_NONCE_COOKIE = "tg_login_nonce"

/** The only address the bot's webhook may point to. */
const PRODUCTION_WEBHOOK_URL = "https://www.golduchet.com/api/telegram/webhook"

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

/** Four digits shown on the site and in the bot so the user can compare them. */
export function newConfirmCode() {
  return String(randomInt(1000, 10000))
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

/**
 * Point the bot's webhook at production. Only the production deployment does
 * this, and the URL is fixed here, never taken from the request: a webhook moved
 * elsewhere would receive the secret header and could forge confirmations.
 */
let webhookChecked = false

export async function ensureWebhook() {
  if (process.env.VERCEL_ENV !== "production" || webhookChecked) return
  const info = await callTelegram<{ url: string }>("getWebhookInfo", {})
  if (info.url !== PRODUCTION_WEBHOOK_URL) {
    await callTelegram("setWebhook", {
      url: PRODUCTION_WEBHOOK_URL,
      secret_token: webhookSecret(),
      allowed_updates: ["message", "callback_query"],
    })
  }
  webhookChecked = true
}
