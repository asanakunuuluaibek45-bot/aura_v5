import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

// CI runs node --test without TypeScript support, so read the patterns
// from the source instead of importing the .ts module.
function stalePatterns() {
  const src = read("lib/stale-deployment.ts")
  const block = src.slice(src.indexOf("STALE_PATTERNS = ["), src.indexOf("]\n", src.indexOf("STALE_PATTERNS = [")))
  return [...block.matchAll(/^\s*\/(.+)\/([a-z]*),?$/gm)].map(([, body, flags]) => new RegExp(body, flags))
}
const isStale = (message) => stalePatterns().some((pattern) => pattern.test(message))

test("recognizes errors from a stale PWA build calling a redeployed server", () => {
  assert.equal(stalePatterns().length, 4)
  assert.ok(isStale("Minified React error #441; visit https://react.dev/errors/441"))
  assert.ok(isStale('Failed to find Server Action "abc". This request might be from an older or newer deployment.'))
  assert.ok(!isStale("Не удалось удалить аккаунт"))
  assert.ok(!isStale("Minified React error #418"))
})

test("PWA checks for updates on return and reloads instead of only toasting", () => {
  const pwa = read("components/shared/pwa-provider.tsx")
  assert.match(pwa, /addEventListener\("visibilitychange", onVisibility\)/)
  assert.match(pwa, /registration\?\.update\(\)/)
  assert.match(pwa, /if \(!isUserEditing\(\)\) \{\s+window\.location\.reload\(\)/)
  assert.match(pwa, /handleStaleDeployment\(event\.reason\)/)
  assert.match(read("components/crm/account-deletion-control.tsx"), /if \(handleStaleDeployment\(error\)\) return/)
})
