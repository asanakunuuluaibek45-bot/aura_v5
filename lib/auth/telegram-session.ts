import { createClient } from "@/lib/supabase/server"
import type { AdminClient } from "@/lib/supabase/admin"

export type TelegramIdentity = {
  id: string
  username: string | null
  firstName: string | null
  lastName: string | null
}

/**
 * Telegram gives no email, but Supabase sessions are issued per email. A new
 * Telegram user gets a placeholder address that is never mailed; it only keys
 * the account. Someone who already has a Google/email account links Telegram
 * in the cabinet instead, which the login page says under the button.
 */
function placeholderEmail(telegramId: string) {
  return `tg${telegramId}@telegram.golduchet.com`
}

/** Create the user and its Telegram link together; undo the user if the link fails. */
async function registerTelegramUser(admin: AdminClient, telegram: TelegramIdentity) {
  const fullName = [telegram.firstName, telegram.lastName].filter(Boolean).join(" ")
  const email = placeholderEmail(telegram.id)
  const { data, error } = await admin.auth.admin.createUser({
    email,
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
  return email
}

/**
 * Sign the browser in as the user linked to this Telegram account, registering a
 * new user for an unknown one. Returns the path to continue to.
 */
export async function signInWithTelegram(admin: AdminClient, telegram: TelegramIdentity) {
  const { data: link, error: linkError } = await admin
    .from("telegram_links")
    .select("user_id")
    .eq("telegram_id", telegram.id)
    .maybeSingle()
  if (linkError) throw new Error(`telegram link lookup failed: ${linkError.message}`)

  let email: string | undefined
  if (link) {
    const { data: found, error } = await admin.auth.admin.getUserById(link.user_id)
    if (error) throw new Error(`getUserById failed: ${error.message}`)
    email = found?.user?.email
  } else {
    email = await registerTelegramUser(admin, telegram)
  }
  if (!email) throw new Error("linked user has no email")

  // A server-side magic link turns the confirmed Telegram identity into a normal
  // Supabase session cookie; the link itself is never sent anywhere.
  const { data: generated, error: generateError } = await admin.auth.admin.generateLink({ type: "magiclink", email })
  const tokenHash = generated?.properties?.hashed_token
  if (generateError || !tokenHash) throw new Error(`generateLink failed: ${generateError?.message ?? "no token"}`)

  const supabase = await createClient()
  const { data: session, error: verifyError } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash })
  if (verifyError || !session.user) throw new Error(`verifyOtp failed: ${verifyError?.message ?? "no user"}`)

  const { data: profile } = await supabase
    .from("profiles")
    .select("shop_name, requested_role")
    .eq("id", session.user.id)
    .maybeSingle()
  return !profile?.shop_name?.trim() || !profile?.requested_role ? "/auth/complete-profile" : "/crm/pos"
}

/** Link Telegram to an existing user. Returns "taken" if another user already has it. */
export async function linkTelegram(admin: AdminClient, userId: string, telegram: TelegramIdentity) {
  const { data: existing, error: lookupError } = await admin
    .from("telegram_links")
    .select("user_id")
    .eq("telegram_id", telegram.id)
    .maybeSingle()
  if (lookupError) throw new Error(`telegram link lookup failed: ${lookupError.message}`)
  if (existing && existing.user_id !== userId) return "taken" as const

  const { error } = await admin.from("telegram_links").upsert(
    { user_id: userId, telegram_id: telegram.id, telegram_username: telegram.username, linked_at: new Date().toISOString() },
    { onConflict: "user_id" },
  )
  // A race with another user linking the same Telegram account hits the unique index.
  if (error) {
    if (error.code === "23505") return "taken" as const
    throw new Error(`telegram link upsert failed: ${error.message}`)
  }
  return "linked" as const
}
