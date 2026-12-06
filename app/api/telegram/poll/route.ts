import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { timingSafeEqual } from "node:crypto"
import {
  hashRequestToken,
  TELEGRAM_COMPLETE_TTL_MS,
  TELEGRAM_NONCE_COOKIE,
  TELEGRAM_REQUEST_TTL_MS,
} from "@/lib/auth/telegram-bot"
import { isSameOriginJson } from "@/lib/auth/telegram-request-guard"
import { linkTelegram, signInWithTelegram } from "@/lib/auth/telegram-session"

type Status = "pending" | "expired" | "ok" | "linked" | "taken" | "error"
const reply = (status: Status, redirect?: string) => {
  const response = NextResponse.json({ status, redirect })
  // Only a finished request clears the cookie: a stale poll from another tab must
  // not wipe the cookie of the newer request that replaced it.
  if (status === "ok" || status === "linked" || status === "taken") response.cookies.delete({ name: TELEGRAM_NONCE_COOKIE, path: "/api/telegram" })
  return response
}

function sameHash(a: string, b: string) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/**
 * The page that started a request polls here with its token, from the same
 * browser (the HttpOnly nonce cookie set by /start must match). Once the user has
 * confirmed in the bot, the request is consumed (single use) and this browser is
 * signed in, or Telegram is linked to the signed-in user.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginJson(request)) return NextResponse.json({ status: "error" }, { status: 403 })
  const nonce = request.cookies.get(TELEGRAM_NONCE_COOKIE)?.value
  if (!nonce) return reply("expired")
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null
  if (typeof body?.token !== "string" || !/^[A-Za-z0-9_-]{20,64}$/.test(body.token)) return reply("expired")

  try {
    const admin = createAdminClient()
    const { data: row, error } = await admin
      .from("telegram_login_requests")
      .select("id, browser_nonce_hash, confirmed_at, created_at")
      .eq("token_hash", hashRequestToken(body.token))
      .maybeSingle()
    if (error) return reply("error")
    if (!row || !sameHash(row.browser_nonce_hash, hashRequestToken(nonce))) return reply("expired")
    const age = Date.now() - new Date(row.created_at).getTime()
    if (age > (row.confirmed_at ? TELEGRAM_COMPLETE_TTL_MS : TELEGRAM_REQUEST_TTL_MS)) return reply("expired")
    if (!row.confirmed_at) return reply("pending")

    // Deleting the confirmed row is the single-use step: a second poll finds nothing.
    const { data: consumed, error: consumeError } = await admin
      .from("telegram_login_requests")
      .delete()
      .eq("id", row.id)
      .not("confirmed_at", "is", null)
      .select("purpose, user_id, telegram_id, telegram_username, telegram_first_name, telegram_last_name")
      .maybeSingle()
    if (consumeError) return reply("error")
    if (!consumed?.telegram_id) return reply("expired")

    const telegram = {
      id: String(consumed.telegram_id),
      username: consumed.telegram_username,
      firstName: consumed.telegram_first_name,
      lastName: consumed.telegram_last_name,
    }

    if (consumed.purpose === "login") return reply("ok", await signInWithTelegram(admin, telegram))

    // A link finishes only for the same signed-in user who started it.
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user || user.id !== consumed.user_id) return reply("error")
    return reply(await linkTelegram(admin, user.id, telegram))
  } catch (error) {
    console.error("Telegram poll failed:", error)
    return reply("error")
  }
}
