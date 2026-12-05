import { createClient as createSupabaseAdminClient } from "@supabase/supabase-js"

/** Service-role client for account deletion. Server-only; never expose it. */
export function createAdminClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Удаление аккаунта пока не настроено на сервере. Обратитесь к администратору.")
  }
  return createSupabaseAdminClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  })
}

export type AdminClient = ReturnType<typeof createAdminClient>

/** Delete an Auth user; a user already gone counts as deleted. */
export async function deleteAuthUser(admin: AdminClient, userId: string) {
  const { error } = await admin.auth.admin.deleteUser(userId)
  if (!error) return

  const { data, error: lookupError } = await admin.auth.admin.getUserById(userId)
  if ((!lookupError && !data.user) || lookupError?.status === 404) return
  throw new Error("Не удалось удалить связанный аккаунт. Повторите попытку.")
}
