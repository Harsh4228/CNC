// A new version was deployed while this tab was open: the page's old script files are gone, so opening another
// screen fails to load its code ("Failed to fetch dynamically imported module"). React.lazy keeps that failure,
// so "Try again" cannot help — a reload fetches the new version. Once only: if it still fails right after the
// reload, the error screen shows instead of reloading in a loop.

const KEY = 'chunk-reload-at'
/** A second failure within this time after the reload is a real error, not an old version */
const GUARD_MS = 30_000

/** Errors of a script file that could not be loaded (Chrome / Firefox / Safari / webpack-style wording) */
export const isChunkLoadError = (error: unknown): boolean => {
  const e = error as { name?: string; message?: string } | null
  const text = `${e?.name ?? ''} ${e?.message ?? ''}`
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Loading chunk [\w-]+ failed|Unable to preload CSS/i.test(text)
}

/** Reloads the page once; false when it already did so just now (then the caller shows its error screen). */
export const reloadOnceForNewVersion = (): boolean => {
  try {
    const last = Number(sessionStorage.getItem(KEY) ?? 0)
    if (Date.now() - last < GUARD_MS) return false
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch {
    // No sessionStorage: the guard cannot work, so no automatic reload (it could loop) — the error screen offers it
    return false
  }
  window.location.reload()
  return true
}
