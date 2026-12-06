import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import {
  botUsername,
  ensureWebhook,
  hashRequestToken,
  newConfirmCode,
  newRequestToken,
  TELEGRAM_COMPLETE_TTL_MS,
  TELEGRAM_NONCE_COOKIE,
} from "@/lib/auth/telegram-bot"
import { isSameOriginJson } from "@/lib/auth/telegram-request-guard"

/** Start a Telegram sign-in or link: returns the bot deep link and the code to compare. */
export async function POST(request: NextRequest) {
  if (!isSameOriginJson(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 })
  const body = (await request.json().catch(() => null)) as { purpose?: unknown } | null
  const purpose = body?.purpose === "link" ? "link" : body?.purpose === "login" ? "login" : null
  if (!purpose) return NextResponse.json({ error: "bad_request" }, { status: 400 })

  let userId: string | null = null
  if (purpose === "link") {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 })
    userId = user.id
  }

  try {
    await ensureWebhook()

    const admin = createAdminClient()
    await admin
      .from("telegram_login_requests")
      .delete()
      .lt("created_at", new Date(Date.now() - TELEGRAM_COMPLETE_TTL_MS).toISOString())

    const token = newRequestToken()
    const nonce = newRequestToken()
    const code = newConfirmCode()
    const { error } = await admin.from("telegram_login_requests").insert({
      token_hash: hashRequestToken(token),
      browser_nonce_hash: hashRequestToken(nonce),
      confirm_code: code,
      purpose,
      user_id: userId,
    })
    if (error) throw new Error(`request insert failed: ${error.message}`)

    const response = NextResponse.json({ token, code, url: `https://t.me/${botUsername()}?start=${token}` })
    // Binds the request to this browser: a leaked t.me link alone cannot finish it.
    response.cookies.set(TELEGRAM_NONCE_COOKIE, nonce, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/api/telegram",
      maxAge: TELEGRAM_COMPLETE_TTL_MS / 1000,
    })
    return response
  } catch (error) {
    console.error("Telegram start failed:", error)
    return NextResponse.json({ error: "unavailable" }, { status: 503 })
  }
}
