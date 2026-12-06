import test from "node:test"
import assert from "node:assert/strict"
import { createHash, createHmac } from "node:crypto"
import { readFileSync } from "node:fs"
import { verifyTelegramAuth, TELEGRAM_AUTH_MAX_AGE_SECONDS } from "../lib/auth/telegram-verify.mjs"

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
const BOT_TOKEN = "123456:test-token"
const NOW = 1_800_000_000

function signed(fields, token = BOT_TOKEN) {
  const check = Object.keys(fields).sort().map((key) => `${key}=${fields[key]}`).join("\n")
  const secret = createHash("sha256").update(token).digest()
  const hash = createHmac("sha256", secret).update(check).digest("hex")
  return new URLSearchParams({ ...fields, hash })
}

const fields = { id: "42", first_name: "Айбек", username: "aibek", auth_date: String(NOW - 5) }

test("accepts data signed with the bot token", () => {
  const result = verifyTelegramAuth(signed(fields), BOT_TOKEN, NOW)
  assert.deepEqual(result, { ok: true, user: { id: "42", username: "aibek", firstName: "Айбек", lastName: null } })
})

test("ignores unsigned extra query parameters", () => {
  const params = signed(fields)
  params.set("next", "/admin")
  assert.equal(verifyTelegramAuth(params, BOT_TOKEN, NOW).ok, true)
})

test("rejects a changed id, another bot's signature and a missing token", () => {
  const tampered = signed(fields)
  tampered.set("id", "43")
  assert.deepEqual(verifyTelegramAuth(tampered, BOT_TOKEN, NOW), { ok: false, reason: "signature" })
  assert.deepEqual(verifyTelegramAuth(signed(fields, "999:other"), BOT_TOKEN, NOW), { ok: false, reason: "signature" })
  assert.deepEqual(verifyTelegramAuth(signed(fields), "", NOW), { ok: false, reason: "missing" })
})

test("rejects stale data so a leaked redirect cannot be replayed", () => {
  const old = signed({ ...fields, auth_date: String(NOW - TELEGRAM_AUTH_MAX_AGE_SECONDS - 1) })
  assert.deepEqual(verifyTelegramAuth(old, BOT_TOKEN, NOW), { ok: false, reason: "expired" })
})

test("telegram links are written only by the server and a new Telegram user is sent to complete the profile", () => {
  const migration = read("supabase/migrations/039_telegram_links.sql")
  assert.match(migration, /telegram_id bigint NOT NULL UNIQUE/)
  assert.match(migration, /REVOKE INSERT, UPDATE ON public\.telegram_links FROM authenticated/)
  assert.doesNotMatch(migration, /FOR (INSERT|UPDATE|ALL)/)

  const login = read("app/auth/telegram/route.ts")
  assert.match(login, /verifyTelegramAuth/)
  // An unknown Telegram account registers, and a failed link never leaves an orphan user.
  assert.match(login, /createUser/)
  assert.match(login, /deleteUser\(data\.user\.id\)/)
  assert.match(login, /\/auth\/complete-profile/)

  const link = read("app/auth/telegram/link/route.ts")
  assert.match(link, /auth\.getUser\(\)/)
  assert.match(link, /"taken"/)

  const widget = read("components/shared/auth/telegram-login-button.tsx")
  assert.doesNotMatch(widget, /TELEGRAM_BOT_TOKEN/)
})
