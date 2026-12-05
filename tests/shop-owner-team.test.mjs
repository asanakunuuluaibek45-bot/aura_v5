import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

test("037 makes shop names unique and registration looks them up in shop_settings", () => {
  const sql = read("supabase/migrations/037_unique_shop_names.sql")
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS shop_settings_shop_name_unique/)
  assert.match(sql, /lower\(pg_catalog\.btrim\(shop_name\)\)/)
  assert.match(sql, /уже существует/)
  // Duplicates are renamed before the index, never deleted.
  assert.ok(sql.indexOf("' (' || v_n || ')'") < sql.indexOf("CREATE UNIQUE INDEX"))
  assert.doesNotMatch(sql, /DELETE FROM public\.shop_settings/)
  assert.equal((sql.match(/public\.find_shop_id_by_name\(v_shop_name\)/g) ?? []).length, 2)
})

test("038 protects the owner and lets only the owner manage admins", () => {
  const sql = read("supabase/migrations/038_shop_owner_team.sql")
  assert.match(sql, /owner_id uuid REFERENCES public\.profiles\(id\) ON DELETE SET NULL/)
  assert.match(sql, /BEFORE UPDATE OF role, status ON public\.profiles/)
  assert.match(sql, /Владельца магазина удалить нельзя/)
  assert.match(sql, /Удалять администраторов может только владелец магазина/)
  assert.match(sql, /Заявки администраторов рассматривает только владелец магазина/)
  assert.match(sql, /p\.shop_id = v_shop_id/)
})

test("member removal revokes access and never deletes the Auth account", () => {
  const cabinet = read("app/actions/cabinet.ts")
  const removal = cabinet.slice(cabinet.indexOf("export async function removeMember"))
  assert.match(removal, /rpc\("shop_remove_member"/)
  // Deleting the Auth user cascades to sales/products (ON DELETE CASCADE).
  assert.doesNotMatch(cabinet, /deleteAuthUser|createAdminClient|auth\.admin/)
  const sql = read("supabase/migrations/038_shop_owner_team.sql")
  assert.match(sql, /SET status = 'rejected', role = NULL/)
  assert.doesNotMatch(sql, /DELETE FROM public\.profiles|auth\.users/)
})

test("038 blocks self-granted super_admin and non-owner handling of admin requests", () => {
  const sql = read("supabase/migrations/038_shop_owner_team.sql")
  assert.match(sql, /OLD\.role::text = 'super_admin' OR NEW\.role::text = 'super_admin'/)
  assert.match(sql, /OLD\.requested_role = 'admin'/)
  assert.match(sql, /p\.requested_role = 'admin'\)\)\s+AND NOT public\.is_business_owner\(\)/)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.business_owner_id\(uuid\) FROM PUBLIC, anon, authenticated/)
})

test("branches can be joined by name but only the owner or super-admin approves", () => {
  const sql = read("supabase/migrations/038_shop_owner_team.sql")
  // Self-approval is limited to a business with no approved member at all.
  assert.match(sql, /business_id = old\.business_id/)
  assert.match(sql, /public\.is_business_owner\(\) AND p\.business_id = public\.my_business_id\(\)/)
  assert.match(sql, /FUNCTION public\.owner_list_pending_requests\(\)/)
  assert.doesNotMatch(read("supabase/migrations/037_unique_shop_names.sql"), /s\.shop_id = s\.business_id/)
  assert.match(read("app/actions/cabinet.ts"), /rpc\("owner_list_pending_requests"\)/)
})

test("logout cannot hang forever on a stuck sync, blocked DB delete or sign-out", () => {
  assert.match(read("lib/sync/sync-engine.ts"), /stopAndDrain\(maxWaitMs = \d+\)/)
  assert.match(read("lib/local-db/db.ts"), /Promise\.race\(\[deletion,/)
  assert.match(read("components/crm/screens/kabinet/index.tsx"), /Promise\.race\(\[\s*supabase\.auth\.signOut/)
})
