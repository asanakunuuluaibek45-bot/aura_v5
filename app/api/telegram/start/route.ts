import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { botUsername, ensureWebhook, hashRequestToken, newRequestToken, TELEGRAM_REQUEST_TTL_MS } from "@/lib/auth/telegram-bot"

/** Start a Telegram sign-in or link: returns the bot deep link the user opens. */
export async function POST(request: NextRequest) {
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
    // Preview deployments must not move the bot's webhook away from production.
    if (!process.env.VERCEL || process.env.VERCEL_ENV === "production") {
      await ensureWebhook(request.nextUrl.origin)
    }

    const admin = createAdminClient()
    await admin
      .from("telegram_login_requests")
      .delete()
      .lt("created_at", new Date(Date.now() - TELEGRAM_REQUEST_TTL_MS).toISOString())

    const token = newRequestToken()
    const { error } = await admin
      .from("telegram_login_requests")
      .insert({ token_hash: hashRequestToken(token), purpose, user_id: userId })
    if (error) throw new Error(`request insert failed: ${error.message}`)

    return NextResponse.json({ token, url: `https://t.me/${botUsername()}?start=${token}` })
  } catch (error) {
    console.error("Telegram start failed:", error)
    return NextResponse.json({ error: "unavailable" }, { status: 503 })
  }
}
