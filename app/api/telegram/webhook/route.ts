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
    .select("id, purpose, telegram_id, confirmed_at, created_at")
    .eq("token_hash", hashRequestToken(token))
    .maybeSingle()
  if (!row || row.confirmed_at || !isFresh(row.created_at) || (row.telegram_id && String(row.telegram_id) !== String(from.id))) {
    await callTelegram("sendMessage", { chat_id: chatId, text: "Ссылка устарела. Нажмите кнопку Telegram на сайте ещё раз." })
    return
  }

  await admin
    .from("telegram_login_requests")
    .update({
      telegram_id: from.id,
      telegram_username: from.username ?? null,
      telegram_first_name: from.first_name ?? null,
      telegram_last_name: from.last_name ?? null,
    })
    .eq("id", row.id)

  // An explicit button, so opening someone else's link alone signs nobody in.
  const text = row.purpose === "link"
    ? "Привязать этот Telegram к вашему аккаунту на www.golduchet.com?"
    : "Войти на сайт www.golduchet.com с этим Telegram?"
  await callTelegram("sendMessage", {
    chat_id: chatId,
    text: `${text}\n\nЕсли вы не нажимали кнопку на сайте сами, ничего не нажимайте.`,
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
  if (valid) {
    await admin
      .from("telegram_login_requests")
      .update({ confirmed_at: new Date().toISOString() })
      .eq("id", row.id)
      .is("confirmed_at", null)
  }

  await callTelegram("answerCallbackQuery", { callback_query_id: query.id })
  if (query.message) {
    await callTelegram("editMessageText", {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      text: valid ? "Готово. Вернитесь на сайт, вход продолжится сам." : "Ссылка устарела. Нажмите кнопку Telegram на сайте ещё раз.",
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
