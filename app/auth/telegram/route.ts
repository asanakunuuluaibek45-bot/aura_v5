import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient, type AdminClient } from "@/lib/supabase/admin"
import { verifyTelegramAuth } from "@/lib/auth/telegram-verify.mjs"

type TelegramUser = { id: string; username: string | null; firstName: string | null; lastName: string | null }

/**
 * The widget gives no email, but Supabase sessions are issued per email. A new
 * Telegram user gets a placeholder address that is never mailed; it only keys
 * the account. Someone who already has a Google/email account should link
 * Telegram in the cabinet instead, which the login page says under the button.
 */
function placeholderEmail(telegramId: string) {
  return `tg${telegramId}@telegram.golduchet.com`
}

/** Create the user and its Telegram link together; undo the user if the link fails. */
async function registerTelegramUser(admin: AdminClient, telegram: TelegramUser) {
  const fullName = [telegram.firstName, telegram.lastName].filter(Boolean).join(" ")
  const { data, error } = await admin.auth.admin.createUser({
    email: placeholderEmail(telegram.id),
    email_confirm: true,
    user_metadata: { full_name: fullName, telegram_username: telegram.username },
  })
  if (error || !data.user) throw new Error(`createUser failed: ${error?.message ?? "no user"}`)

  const { error: linkError } = await admin
    .from("telegram_links")
    .insert({ user_id: data.user.id, telegram_id: telegram.id, telegram_username: telegram.username })
  if (linkError) {
    await admin.auth.admin.deleteUser(data.user.id)
    throw new Error(`telegram link insert failed: ${linkError.message}`)
  }
  return { userId: data.user.id, email: placeholderEmail(telegram.id) }
}

/**
 * Telegram Login Widget redirect target. A linked Telegram account signs in to
 * its user; an unknown one registers a new user, who then fills in the shop and
 * role on /auth/complete-profile like a Google registration.
 */
export async function GET(request: NextRequest) {
  const { origin, searchParams } = request.nextUrl
  const back = (code: string) => NextResponse.redirect(`${origin}/auth/login?telegram=${code}`)

  const result = verifyTelegramAuth(searchParams, process.env.TELEGRAM_BOT_TOKEN ?? "", Math.floor(Date.now() / 1000))
  if (!result.ok) return back(result.reason === "expired" ? "expired" : "invalid")

  let destination = `${origin}/crm/pos`
  try {
    const admin = createAdminClient()
    const { data: link, error: linkError } = await admin
      .from("telegram_links")
      .select("user_id")
      .eq("telegram_id", result.user.id)
      .maybeSingle()
    if (linkError) return back("error")

    let email: string | undefined
    if (link) {
      const { data: found, error: userError } = await admin.auth.admin.getUserById(link.user_id)
      if (userError) return back("error")
      email = found?.user?.email
    } else {
      email = (await registerTelegramUser(admin, result.user)).email
    }
    if (!email) return back("error")

    // A server-side magic link turns the verified Telegram identity into a normal
    // Supabase session cookie; the link itself is never sent anywhere.
    const { data: generated, error: generateError } = await admin.auth.admin.generateLink({ type: "magiclink", email })
    const tokenHash = generated?.properties?.hashed_token
    if (generateError || !tokenHash) return back("error")

    const supabase = await createClient()
    const { data: session, error: verifyError } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash })
    if (verifyError || !session.user) return back("error")

    const { data: profile } = await supabase
      .from("profiles")
      .select("shop_name, requested_role")
      .eq("id", session.user.id)
      .maybeSingle()
    if (!profile?.shop_name?.trim() || !profile?.requested_role) destination = `${origin}/auth/complete-profile`
  } catch (error) {
    console.error("Telegram login failed:", error)
    return back("error")
  }

  return NextResponse.redirect(destination)
}
