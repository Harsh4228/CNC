// A new version was deployed while this page was open. Instead of asking for Ctrl+F5, the page notices
// (/version.json, written by every build — vite.config.ts) and moves to the new version at the next screen change,
// when nothing is being typed. A note says so, with "Update now". Checked every minute and when the tab comes back.
// The API, live updates and the operator tablet's outbox are untouched: the outbox lives on the device and is sent
// after the reload as before.

const CHECK_EVERY_MS = 60_000
let pending = false
let listeners: (() => void)[] = []

/** The version the server has now (null when it cannot be read: offline, dev server) */
const deployedVersion = async (): Promise<string | null> => {
  try {
    const r = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!r.ok) return null
    const body = await r.json() as { version?: string }
    return typeof body.version === 'string' ? body.version : null
  } catch { return null }
}

const check = async () => {
  if (pending) return
  const v = await deployedVersion()
  if (v && v !== __APP_VERSION__) {
    pending = true
    listeners.forEach(l => l())
  }
}

/** True once a newer version is deployed */
export const updatePending = () => pending
/** Called once when a newer version is found */
export const onUpdateFound = (fn: () => void) => { listeners.push(fn); return () => { listeners = listeners.filter(l => l !== fn) } }

/** Loads the new version (the current address is kept) */
export const applyUpdate = () => window.location.reload()

/** Starts the checks (production only: the dev server has no version.json) */
export const startUpdateChecks = () => {
  if (!import.meta.env.PROD) return
  setInterval(() => { void check() }, CHECK_EVERY_MS)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void check() })
  window.addEventListener('focus', () => { void check() })
  window.addEventListener('online', () => { void check() })
}
