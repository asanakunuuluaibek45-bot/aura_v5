import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"

const kassa = readFileSync(new URL("../components/crm/screens/kassa/index.tsx", import.meta.url), "utf8")
const cabinet = readFileSync(new URL("../app/actions/cabinet.ts", import.meta.url), "utf8")
const cart = readFileSync(new URL("../components/crm/screens/kassa/kassa-cart.tsx", import.meta.url), "utf8")
const migration = readFileSync(new URL("../supabase/migrations/031_fiscal_receipt_default.sql", import.meta.url), "utf8")
const schema = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8")

test("cashier defaults to fiscal when no shop preference is available", () => {
  assert.match(kassa, /defaultReceiptType = "fiscal"/)
  assert.match(cabinet, /if \(!shopId\) return "fiscal"/)
  assert.match(cabinet, /if \(error\) return "fiscal"/)
  assert.match(cabinet, /storedValue == null \? "fiscal"/)
})

test("receipt migration updates legacy ask defaults and preserves explicit choices", () => {
  assert.match(migration, /ALTER COLUMN default_receipt_type SET DEFAULT 'fiscal'/)
  assert.match(migration, /WHERE default_receipt_type IS NULL\s+OR default_receipt_type = 'ask'/)
  assert.match(schema, /\\ir migrations\/031_fiscal_receipt_default\.sql/)
})

test("checkout extras collapse and reset stays in the cart header", () => {
  assert.match(cart, /Дополнительно/)
  assert.match(cart, /aria-expanded=\{isAdditionalOpen\}/)
  assert.match(cart, /<RefreshCw className="h-3 w-3" \/>[\s\S]*?Сбросить/)
  assert.match(cart, /Продать/)
  assert.doesNotMatch(cart, /isMobile && \(\s*<div className="flex items-end justify-end">/)
})
