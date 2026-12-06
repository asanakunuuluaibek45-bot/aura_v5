import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { verifyTelegramAuth } from "@/lib/auth/telegram-verify.mjs"

/** Telegram Login Widget redirect target for linking Telegram to the signed-in user. */
export async function GET(request: NextRequest) {
  const { origin, searchParams } = request.nextUrl
  const back = (code: string) => NextResponse.redirect(`${origin}/crm/cabinet?telegram=${code}`)

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(`${origin}/auth/login`)

  const result = verifyTelegramAuth(searchParams, process.env.TELEGRAM_BOT_TOKEN ?? "", Math.floor(Date.now() / 1000))
  if (!result.ok) return back(result.reason === "expired" ? "expired" : "invalid")

  try {
    const admin = createAdminClient()
    const { data: existing, error: lookupError } = await admin
      .from("telegram_links")
      .select("user_id")
      .eq("telegram_id", result.user.id)
      .maybeSingle()
    if (lookupError) return back("error")
    if (existing && existing.user_id !== user.id) return back("taken")

    const { error } = await admin.from("telegram_links").upsert(
      { user_id: user.id, telegram_id: result.user.id, telegram_username: result.user.username, linked_at: new Date().toISOString() },
      { onConflict: "user_id" },
    )
    // A race with another user linking the same Telegram account hits the unique index.
    if (error) return back(error.code === "23505" ? "taken" : "error")
  } catch (error) {
    console.error("Telegram link failed:", error)
    return back("error")
  }

  return back("linked")
}
