// Last time someone used the app (touch, click, typing, scrolling, mouse) — in ANY tab of this browser.
// Drives the session: the access token is renewed only while the app is in use, and a shared shop-floor device
// signs out after its idle time. Shared between tabs through localStorage (written at most every few seconds).

const KEY = 'cnc-last-activity'
const EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const
/** Ignore events closer together than this (pointermove fires constantly) */
const THROTTLE_MS = 2_000
const SHARE_MS = 5_000

let last = Date.now()
let shared = 0
let started = false

const share = (now: number) => {
  if (now - shared < SHARE_MS) return
  shared = now
  try { localStorage.setItem(KEY, String(now)) } catch { /* private mode / full storage: this tab still counts */ }
}

/** Records use of the app now (also callable directly, e.g. "I'm still here"). */
export const markActivity = () => {
  const now = Date.now()
  if (now - last < THROTTLE_MS) return
  last = now
  share(now)
}

/** Latest activity in this browser (this tab or another). */
export const lastActivity = (): number => {
  let other = 0
  try { other = Number(localStorage.getItem(KEY)) || 0 } catch { /* ignore */ }
  return Math.max(last, other)
}

export const startActivityTracking = () => {
  if (started || typeof window === 'undefined') return
  started = true
  markActivity()
  for (const ev of EVENTS) window.addEventListener(ev, markActivity, { passive: true, capture: true })
  // Coming back to the tab counts as use
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') markActivity() })
}
