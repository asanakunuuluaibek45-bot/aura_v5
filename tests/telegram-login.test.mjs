import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, existsSync } from "node:fs"

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

test("login requests are server-only and store only a token hash", () => {
  const migration = read("supabase/migrations/040_telegram_login_requests.sql")
  assert.match(migration, /token_hash text NOT NULL UNIQUE/)
  assert.doesNotMatch(migration, /\btoken text\b/)
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/)
  assert.match(migration, /REVOKE ALL ON public\.telegram_login_requests FROM anon, authenticated/)
  assert.doesNotMatch(migration, /CREATE POLICY/)
})

test("telegram links stay server-written", () => {
  const migration = read("supabase/migrations/039_telegram_links.sql")
  assert.match(migration, /telegram_id bigint NOT NULL UNIQUE/)
  assert.match(migration, /REVOKE INSERT, UPDATE ON public\.telegram_links FROM authenticated/)
  assert.doesNotMatch(migration, /FOR (INSERT|UPDATE|ALL)/)
})

test("the webhook trusts only Telegram and needs an explicit confirmation", () => {
  const webhook = read("app/api/telegram/webhook/route.ts")
  assert.match(webhook, /x-telegram-bot-api-secret-token/)
  assert.match(webhook, /timingSafeEqual/)
  assert.match(webhook, /status: 401/)
  // /start alone only offers a button; the request is confirmed by that button,
  // and only for the same Telegram user who opened the link.
  assert.match(webhook, /callback_data: `c:\$\{row\.id\}`/)
  assert.match(webhook, /String\(row\.telegram_id\) === String\(query\.from\.id\)/)
  const startHandler = webhook.slice(webhook.indexOf("async function handleStart"), webhook.indexOf("async function handleConfirm"))
  assert.doesNotMatch(startHandler, /confirmed_at:/)
  assert.match(startHandler, /telegram_id\.is\.null/)
  assert.match(startHandler, /confirm_code/)
})

test("a confirmed request is single use and a link needs the same signed-in user", () => {
  const poll = read("app/api/telegram/poll/route.ts")
  assert.match(poll, /\.delete\(\)\s*\.eq\("id", row\.id\)\s*\.not\("confirmed_at", "is", null\)/)
  assert.match(poll, /TELEGRAM_REQUEST_TTL_MS/)
  assert.match(poll, /user\.id !== consumed\.user_id/)
  // Only the browser that started the request (HttpOnly nonce cookie) can finish it,
  // and cross-site form posts are refused.
  assert.match(poll, /TELEGRAM_NONCE_COOKIE/)
  assert.match(poll, /sameHash\(row\.browser_nonce_hash, hashRequestToken\(nonce\)\)/)
  assert.match(poll, /isSameOriginJson\(request\)/)
  const guard = read("lib/auth/telegram-request-guard.ts")
  assert.match(guard, /application\/json/)
  assert.match(guard, /sec-fetch-site/)

  const start = read("app/api/telegram/start/route.ts")
  assert.match(start, /hashRequestToken\(token\)/)
  assert.match(start, /httpOnly: true/)
  assert.match(start, /isSameOriginJson\(request\)/)

  // The webhook address is fixed in code, never derived from the request.
  const bot = read("lib/auth/telegram-bot.ts")
  assert.match(bot, /PRODUCTION_WEBHOOK_URL = "https:\/\/www\.golduchet\.com\/api\/telegram\/webhook"/)
  assert.match(bot, /VERCEL_ENV !== "production"/)
  assert.doesNotMatch(start, /ensureWebhook\(request/)
})

test("an unknown Telegram user registers without leaving an orphan account", () => {
  const session = read("lib/auth/telegram-session.ts")
  assert.match(session, /createUser/)
  assert.match(session, /deleteUser\(data\.user\.id\)/)
  assert.match(session, /\/auth\/complete-profile/)
})

test("the bot token never reaches the browser", () => {
  const button = read("components/shared/auth/telegram-login-button.tsx")
  assert.doesNotMatch(button, /TELEGRAM_BOT_TOKEN/)
  assert.match(button, /\/api\/telegram\/start/)
  assert.ok(!existsSync(new URL("../app/auth/telegram/route.ts", import.meta.url)), "widget login route removed")
})
