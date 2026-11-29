import assert from "node:assert/strict"
import test from "node:test"
import { computeDisplayBalances } from "../lib/cash.ts"

function sale(overrides = {}) {
  return {
    id: "sale-id",
    total: 0,
    payment_method: "cash",
    amount_cash: 0,
    amount_electronic: 0,
    created_at: "2026-11-29T10:00:00.000Z",
    client_op_id: "sale-op",
    sync_status: "pending",
    cash_operation_id: "sale-cash",
    ...overrides,
  }
}

function operation(overrides = {}) {
  return {
    id: "sale-cash",
    type: "income",
    amount: 20_000,
    source: "cash",
    created_at: "2026-11-29T10:00:00.000Z",
    client_op_id: "sale-op:cash",
    ...overrides,
  }
}

test("adds a pending local sale to the server balance exactly once", () => {
  const pendingSale = sale({ total: 20_000, amount_cash: 20_000 })

  assert.deepEqual(
    computeDisplayBalances(
      { cash: 0, electronic: 0, total: 0 },
      [pendingSale],
      [operation()],
    ),
    { cash: 20_000, electronic: 0, total: 20_000 },
  )
})

test("splits a pending mixed-payment sale over the server ledger", () => {
  const pendingSale = sale({
    payment_method: "mixed",
    total: 12_000,
    amount_cash: 5_000,
    amount_electronic: 7_000,
  })

  assert.deepEqual(
    computeDisplayBalances(
      { cash: 10_000, electronic: 3_000, total: 13_000 },
      [pendingSale],
      [operation({ amount: 12_000, source: "mixed", amount_cash: 5_000, amount_electronic: 7_000 })],
    ),
    { cash: 15_000, electronic: 10_000, total: 25_000 },
  )
})

test("does not overlay a sale after it is confirmed by the server", () => {
  assert.deepEqual(
    computeDisplayBalances(
      { cash: 20_000, electronic: 0, total: 20_000 },
      [sale({ total: 20_000, sync_status: "confirmed" })],
      [operation()],
    ),
    { cash: 20_000, electronic: 0, total: 20_000 },
  )
})

test("offline fallback includes pending sales and excludes rejected sales", () => {
  const pendingSale = sale({ total: 20_000, amount_cash: 20_000 })
  const rejectedSale = sale({
    id: "rejected-sale",
    total: 50_000,
    amount_cash: 50_000,
    client_op_id: "rejected-op",
    cash_operation_id: "rejected-cash",
    sync_status: "rejected",
  })

  assert.deepEqual(
    computeDisplayBalances(null, [pendingSale, rejectedSale], [
      operation(),
      operation({
        id: "rejected-cash",
        amount: 50_000,
        client_op_id: "rejected-op:cash",
      }),
      operation({
        id: "manual-income",
        amount: 3_000,
        client_op_id: "manual-op",
      }),
    ]),
    { cash: 23_000, electronic: 0, total: 23_000 },
  )
})
