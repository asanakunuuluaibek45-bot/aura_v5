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
  assert.match(sql, /Одобрять администраторов может только владелец магазина/)
  assert.match(sql, /p\.shop_id = v_shop_id/)
})

test("cabinet member removal is authorized by the database before the service-role delete", () => {
  const cabinet = read("app/actions/cabinet.ts")
  const removal = cabinet.slice(cabinet.indexOf("export async function removeMember"))
  const check = removal.indexOf("assert_can_remove_shop_member")
  const del = removal.indexOf("deleteAuthUser(")
  assert.ok(check > 0 && del > check, "permission check must run before deletion")
  assert.match(removal, /if \(error\) throw/)
})

test("logout cannot hang forever on a stuck sync, blocked DB delete or sign-out", () => {
  assert.match(read("lib/sync/sync-engine.ts"), /stopAndDrain\(maxWaitMs = \d+\)/)
  assert.match(read("lib/local-db/db.ts"), /Promise\.race\(\[deletion,/)
  assert.match(read("components/crm/screens/kabinet/index.tsx"), /Promise\.race\(\[\s*supabase\.auth\.signOut/)
})
