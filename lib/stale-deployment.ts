import { toast } from "sonner"

/**
 * An installed PWA can keep running an old build for days while the server
 * is redeployed. Calls to server actions from that old build then fail
 * (Next.js cannot find the action; production React reports it as a
 * minified error). Reloading loads the current build. Offline data and the
 * unsynced queue live in IndexedDB, not in the page, so a reload keeps them.
 */
const STALE_PATTERNS = [
  /Failed to find Server Action/i,
  /Server Action .* was not found/i,
  /older or newer deployment/i,
  /Minified React error #441/i,
]

export function isStaleDeploymentError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  return STALE_PATTERNS.some((pattern) => pattern.test(message))
}

const RELOAD_GUARD_KEY = "aura-stale-reload-at"

/** Reload once to pick up the current build. Returns false if it just did. */
export function reloadForNewVersion(): boolean {
  try {
    // Avoid a reload loop if the error is not actually caused by a stale build.
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || 0)
    if (Date.now() - last < 30_000) return false
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()))
  } catch {
    // sessionStorage unavailable: reload anyway.
  }
  toast.info("Приложение обновилось, перезагружаем…")
  setTimeout(() => window.location.reload(), 800)
  return true
}

/** Use in catch blocks: true when the error was handled by a reload. */
export function handleStaleDeployment(error: unknown): boolean {
  return isStaleDeploymentError(error) && reloadForNewVersion()
}

/** True while the user is typing, so an automatic reload would lose input. */
export function isUserEditing(): boolean {
  const el = document.activeElement as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable
}
