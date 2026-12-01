import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classifySyncError } from "../lib/sync/sync-errors.ts";
import { requireStockConnection } from "../lib/offline-policy.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("billing freeze pauses cloud writes and notifies the shop", () => {
  const migration = read("../supabase/migrations/029_shop_freeze_read_only.sql");
  const schema = read("../supabase/schema.sql");

  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.block_frozen_shop_write/);
  assert.match(migration, /BEFORE INSERT OR UPDATE OR DELETE/);
  assert.match(migration, /settings\.is_frozen OR settings\.subscription_status = 'frozen'/);
  assert.match(migration, /SHOP_FROZEN:/);
  assert.match(migration, /'Доступ к магазину приостановлен'/);
  assert.match(migration, /'Доступ к магазину восстановлен'/);
  assert.match(migration, /recipient_profile_id, created_by/);
  assert.match(schema, /migrations\/029_shop_freeze_read_only\.sql/);
});

test("outbox operations rejected by a freeze stay retryable", () => {
  assert.equal(
    classifySyncError({ code: "P0001", message: "SHOP_FROZEN: changes paused" }),
    "transient",
  );
});

test("frozen shops cannot add, edit, or delete products even with a live network", () => {
  assert.throws(
    () => requireStockConnection(true, true),
    /приостановлено из-за неоплаты/,
  );
  assert.doesNotThrow(() => requireStockConnection(true, false));
});

test("frozen shops enter a local mode while retaining product and billing notices", () => {
  const dashboard = read("../components/crm/dashboard.tsx");
  const productRecord = read("../lib/local-db/product-record.ts");
  const title = read("../app/layout.tsx");
  const management = read("../components/crm/admin/admin-shop-management.tsx");

  assert.match(dashboard, /Магазин временно работает в офлайн-режиме/);
  assert.match(dashboard, /Доступ к изменению товаров приостановлен из-за неоплаты/);
  assert.match(productRecord, /requireStockConnection\([^;]+input\.shopFrozen/);
  assert.doesNotMatch(title, /\(Local-First\)/);
  assert.match(management, /grid-cols-1[\s\S]*sm:grid-cols-2/);
  assert.match(management, /sm:col-span-2/);
});
