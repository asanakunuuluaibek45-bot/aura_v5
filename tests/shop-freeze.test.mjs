import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classifySyncError } from "../lib/sync/sync-errors.ts";
import { requireStockConnection } from "../lib/offline-policy.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("billing freeze restricts product catalog writes and notifies the shop", () => {
  const migration = read("../supabase/migrations/029_shop_freeze_read_only.sql");
  const schema = read("../supabase/schema.sql");

  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.block_frozen_shop_write/);
  assert.match(migration, /BEFORE INSERT OR UPDATE OR DELETE/);
  assert.match(migration, /CREATE TRIGGER frozen_shop_write_guard[\s\S]*ON public\.products/);
  assert.doesNotMatch(migration, /BEFORE INSERT OR UPDATE OR DELETE ON public\.%I/);
  assert.match(migration, /current_user IN \('authenticated', 'anon'\)/);
  assert.match(migration, /NEW\.deleted_at IS DISTINCT FROM OLD\.deleted_at/);
  assert.match(migration, /settings\.is_frozen OR settings\.subscription_status = 'frozen'/);
  assert.match(migration, /SHOP_FROZEN:/);
  assert.match(migration, /'Ограничено изменение товаров'/);
  assert.match(migration, /'Изменение товаров восстановлено'/);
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

test("frozen shops explain non-payment without suggesting offline simulation", () => {
  const dashboard = read("../components/crm/dashboard.tsx");
  const productRecord = read("../lib/local-db/product-record.ts");
  const productDialog = read("../components/crm/screens/sklad/add-edit-Product/product-dialog.tsx");
  const online = read("../hooks/use-online.ts");
  const sync = read("../lib/sync/sync-engine.ts");
  const title = read("../app/layout.tsx");
  const management = read("../components/crm/admin/admin-shop-management.tsx");

  assert.match(dashboard, /Магазин заморожен из-за неоплаты/);
  assert.match(dashboard, /Мы не стали блокировать продажи и кассу, чтобы вы могли продолжить работу — пожалуйста, погасите задолженность/);
  assert.doesNotMatch(dashboard, /имитации офлайн-доступа/);
  assert.match(productRecord, /requireStockConnection\([^;]+input\.shopFrozen/);
  assert.match(productDialog, /disabled=\{saving \|\| !online \|\| shopFrozen\}/);
  assert.match(online, /export function useOnline\(\)\s*\{\s*return useNetworkOnline\(\)/);
  assert.doesNotMatch(sync, /this\.stopped \|\| this\.isShopFrozen \|\| !this\.shopFreezeStateVerified/);
  assert.doesNotMatch(title, /\(Local-First\)/);
  assert.match(management, /grid-cols-1[\s\S]*sm:grid-cols-2/);
  assert.match(management, /sm:col-span-2/);
});
