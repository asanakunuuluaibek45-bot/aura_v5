import { createHash, createHmac, timingSafeEqual } from "node:crypto"

/** Widget data older than this is refused, so a leaked redirect URL cannot be replayed later. */
export const TELEGRAM_AUTH_MAX_AGE_SECONDS = 10 * 60

const SIGNED_FIELDS = ["id", "first_name", "last_name", "username", "photo_url", "auth_date"]

/**
 * Check Telegram Login Widget data as https://core.telegram.org/widgets/login#checking-authorization
 * describes: HMAC-SHA256 over the sorted "key=value" lines, keyed by SHA-256 of the bot token.
 *
 * @param {URLSearchParams} params the query the widget redirected with
 * @param {string} botToken server-only bot token
 * @param {number} nowSeconds current Unix time
 * @returns {{ ok: true, user: { id: string, username: string | null, firstName: string | null, lastName: string | null } } | { ok: false, reason: "missing" | "signature" | "expired" }}
 */
export function verifyTelegramAuth(params, botToken, nowSeconds) {
  const hash = params.get("hash")
  const id = params.get("id")
  const authDate = Number(params.get("auth_date"))
  if (!botToken || !hash || !id || !/^\d+$/.test(id) || !Number.isFinite(authDate)) {
    return { ok: false, reason: "missing" }
  }

  const dataCheckString = SIGNED_FIELDS
    .filter((key) => params.has(key))
    .sort()
    .map((key) => `${key}=${params.get(key)}`)
    .join("\n")
  const secret = createHash("sha256").update(botToken).digest()
  const expected = createHmac("sha256", secret).update(dataCheckString).digest()
  const received = Buffer.from(hash, "hex")
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return { ok: false, reason: "signature" }
  }

  const age = nowSeconds - authDate
  if (age < -60 || age > TELEGRAM_AUTH_MAX_AGE_SECONDS) return { ok: false, reason: "expired" }

  return {
    ok: true,
    user: {
      id,
      username: params.get("username"),
      firstName: params.get("first_name"),
      lastName: params.get("last_name"),
    },
  }
}
