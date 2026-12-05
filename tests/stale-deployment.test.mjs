import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { isStaleDeploymentError } from "../lib/stale-deployment.ts"

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

test("recognizes errors from a stale PWA build calling a redeployed server", () => {
  assert.ok(isStaleDeploymentError(new Error("Minified React error #441; visit https://react.dev/errors/441")))
  assert.ok(isStaleDeploymentError(new Error('Failed to find Server Action "abc". This request might be from an older or newer deployment.')))
  assert.ok(!isStaleDeploymentError(new Error("Не удалось удалить аккаунт")))
  assert.ok(!isStaleDeploymentError(new Error("Minified React error #418")))
  assert.ok(!isStaleDeploymentError(null))
})

test("PWA checks for updates on return and reloads instead of only toasting", () => {
  const pwa = read("components/shared/pwa-provider.tsx")
  assert.match(pwa, /addEventListener\("visibilitychange", onVisibility\)/)
  assert.match(pwa, /registration\?\.update\(\)/)
  assert.match(pwa, /if \(!isUserEditing\(\)\) \{\s+window\.location\.reload\(\)/)
  assert.match(pwa, /handleStaleDeployment\(event\.reason\)/)
  assert.match(read("components/crm/account-deletion-control.tsx"), /if \(handleStaleDeployment\(error\)\) return/)
})
