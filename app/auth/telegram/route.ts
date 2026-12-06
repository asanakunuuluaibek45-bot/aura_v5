import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { verifyTelegramAuth } from "@/lib/auth/telegram-verify.mjs"

/**
 * Telegram Login Widget redirect target for signing in. Only a Telegram account
 * already linked in the cabinet can sign in: the widget gives no email, so an
 * unknown Telegram account is sent back instead of getting a second user.
 */
export async function GET(request: NextRequest) {
  const { origin, searchParams } = request.nextUrl
  const back = (code: string) => NextResponse.redirect(`${origin}/auth/login?telegram=${code}`)

  const result = verifyTelegramAuth(searchParams, process.env.TELEGRAM_BOT_TOKEN ?? "", Math.floor(Date.now() / 1000))
  if (!result.ok) return back(result.reason === "expired" ? "expired" : "invalid")

  try {
    const admin = createAdminClient()
    const { data: link, error: linkError } = await admin
      .from("telegram_links")
      .select("user_id")
      .eq("telegram_id", result.user.id)
      .maybeSingle()
    if (linkError) return back("error")
    if (!link) return back("not_linked")

    const { data: found, error: userError } = await admin.auth.admin.getUserById(link.user_id)
    const email = found?.user?.email
    if (userError || !email) return back("error")

    // A server-side magic link turns the verified Telegram identity into a normal
    // Supabase session cookie; the link itself is never sent anywhere.
    const { data: generated, error: generateError } = await admin.auth.admin.generateLink({ type: "magiclink", email })
    const tokenHash = generated?.properties?.hashed_token
    if (generateError || !tokenHash) return back("error")

    const supabase = await createClient()
    const { error: verifyError } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash })
    if (verifyError) return back("error")
  } catch (error) {
    console.error("Telegram login failed:", error)
    return back("error")
  }

  return NextResponse.redirect(`${origin}/crm/pos`)
}
