import { timingSafeEqual } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { callTelegram, hashRequestToken, TELEGRAM_REQUEST_TTL_MS, webhookSecret } from "@/lib/auth/telegram-bot"

type TelegramFrom = { id: number; username?: string; first_name?: string; last_name?: string }
type Update = {
  message?: { text?: string; chat: { id: number; type: string }; from?: TelegramFrom }
  callback_query?: { id: string; data?: string; from: TelegramFrom; message?: { chat: { id: number }; message_id: number } }
}

const START_WITH_TOKEN = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{20,64})$/
const CONFIRM = /^c:([0-9a-f-]{36})$/
const EXPIRED_TEXT = "Ссылка устарела. Нажмите кнопку Telegram на сайте ещё раз."

function isFromTelegram(request: NextRequest) {
  const received = Buffer.from(request.headers.get("x-telegram-bot-api-secret-token") ?? "")
  const expected = Buffer.from(webhookSecret())
  return received.length === expected.length && timingSafeEqual(received, expected)
}

const isFresh = (createdAt: string) => Date.now() - new Date(createdAt).getTime() <= TELEGRAM_REQUEST_TTL_MS

async function handleStart(chatId: number, from: TelegramFrom, token: string) {
  const admin = createAdminClient()
  const { data: row } = await admin
    .from("telegram_login_requests")
    .select("id, purpose, user_id, confirm_code, telegram_id, confirmed_at, created_at")
    .eq("token_hash", hashRequestToken(token))
    .maybeSingle()
  if (!row || row.confirmed_at || !isFresh(row.created_at)) {
    await callTelegram("sendMessage", { chat_id: chatId, text: EXPIRED_TEXT })
    return
  }

  // Claim the request for this Telegram user only if nobody else has: two
  // simultaneous /start messages with one token cannot both win.
  const { data: claimed } = await admin
    .from("telegram_login_requests")
    .update({
      telegram_id: from.id,
      telegram_username: from.username ?? null,
      telegram_first_name: from.first_name ?? null,
      telegram_last_name: from.last_name ?? null,
    })
    .eq("id", row.id)
    .or(`telegram_id.is.null,telegram_id.eq.${from.id}`)
    .select("id")
    .maybeSingle()
  if (!claimed) {
    await callTelegram("sendMessage", { chat_id: chatId, text: EXPIRED_TEXT })
    return
  }

  // An explicit button plus the code shown on the site, so a link someone else
  // sent you is recognisable: the code would not match your own screen.
  let question = "Войти на сайт www.golduchet.com с этим Telegram?"
  if (row.purpose === "link" && row.user_id) {
    const { data: target } = await admin.auth.admin.getUserById(row.user_id)
    question = `Привязать этот Telegram к аккаунту ${target?.user?.email ?? ""} на www.golduchet.com?`
  }
  await callTelegram("sendMessage", {
    chat_id: chatId,
    text:
      `${question}\n\nКод на сайте: ${row.confirm_code}\n` +
      "Подтверждайте, только если вы сами нажали кнопку на сайте и видите там этот же код.",
    reply_markup: { inline_keyboard: [[{ text: "Подтвердить", callback_data: `c:${row.id}` }]] },
  })
}

async function handleConfirm(query: NonNullable<Update["callback_query"]>, requestId: string) {
  const admin = createAdminClient()
  const { data: row } = await admin
    .from("telegram_login_requests")
    .select("id, telegram_id, confirmed_at, created_at")
    .eq("id", requestId)
    .maybeSingle()
  const valid = row && !row.confirmed_at && isFresh(row.created_at) && String(row.telegram_id) === String(query.from.id)

  let confirmed = false
  if (valid) {
    const { data: updated, error } = await admin
      .from("telegram_login_requests")
      .update({ confirmed_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("telegram_id", query.from.id)
      .is("confirmed_at", null)
      .select("id")
      .maybeSingle()
    confirmed = !error && Boolean(updated)
  }

  await callTelegram("answerCallbackQuery", { callback_query_id: query.id })
  if (query.message) {
    await callTelegram("editMessageText", {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      text: confirmed ? "Готово. Вернитесь на сайт, вход продолжится сам." : EXPIRED_TEXT,
    })
  }
}

/** Telegram bot webhook: /start <token> and the "Подтвердить" button. */
export async function POST(request: NextRequest) {
  if (!process.env.TELEGRAM_BOT_TOKEN || !isFromTelegram(request)) {
    return NextResponse.json({ ok: false }, { status: 401 })
  }

  try {
    const update = (await request.json()) as Update
    const message = update.message
    if (message?.from && message.chat.type === "private" && message.text) {
      const match = START_WITH_TOKEN.exec(message.text.trim())
      if (match) await handleStart(message.chat.id, message.from, match[1])
      else if (message.text.startsWith("/start")) {
        await callTelegram("sendMessage", {
          chat_id: message.chat.id,
          text: "Это бот GOLDUCHET. Чтобы войти, нажмите кнопку Telegram на сайте www.golduchet.com.",
        })
      }
    }

    const confirm = update.callback_query?.data ? CONFIRM.exec(update.callback_query.data) : null
    if (update.callback_query && confirm) await handleConfirm(update.callback_query, confirm[1])
  } catch (error) {
    // Telegram retries non-2xx answers; a failed update should not loop.
    console.error("Telegram webhook failed:", error)
  }
  return NextResponse.json({ ok: true })
}
