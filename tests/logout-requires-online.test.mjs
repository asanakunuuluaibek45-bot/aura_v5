import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

test("logout is refused offline and while changes can still be sent", () => {
  const cabinet = read("components/crm/screens/kabinet/index.tsx")
  const logout = cabinet.slice(cabinet.indexOf("const handleLogout"), cabinet.indexOf("logoutDeviceAccount({ discardUnsynced })"))
  assert.ok(logout.indexOf("!navigator.onLine") < logout.indexOf("getOutboxStatusSummary"))
  assert.match(logout, /if \(summary\.pendingCount > 0\) \{\s+setDiscardCount\(null\)/)
  // Only server-rejected operations can be discarded, after a warning.
  assert.match(logout, /summary\.needsAttentionCount > 0 && !discardUnsynced/)
  assert.match(cabinet, /disabled=\{!connected\}/)
})

test("account deletion requires the internet", () => {
  const control = read("components/crm/account-deletion-control.tsx")
  assert.match(control, /useOnline\(\)/)
  assert.match(control, /if \(!navigator\.onLine\) \{/)
  assert.match(control, /disabled=\{!connected\}/)
})
