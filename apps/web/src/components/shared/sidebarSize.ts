// Sidebar width (desktop). Dragging its right edge resizes it between MIN and MAX and it stays at that width;
// dragged past COLLAPSE_AT it folds to icons (CLOSED). The width is kept in this browser (localStorage).
// AppLayout publishes the width as the CSS variable --sidebar-w; the sidebar, the top bar and the page follow it.
export const SIDEBAR_CLOSED = 64
export const SIDEBAR_MIN = 200
export const SIDEBAR_DEFAULT = 256
export const SIDEBAR_MAX = 400
export const SIDEBAR_COLLAPSE_AT = 140
export const SIDEBAR_WIDTH_KEY = 'sidebar-width'

export const clampSidebarWidth = (w: number) => Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(w)))

export function readSidebarWidth(): number {
  try {
    const n = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
    return n >= SIDEBAR_MIN && n <= SIDEBAR_MAX ? n : SIDEBAR_DEFAULT
  } catch { return SIDEBAR_DEFAULT }
}

export function saveSidebarWidth(w: number) {
  try { localStorage.setItem(SIDEBAR_WIDTH_KEY, String(w)) } catch { /* private mode: kept for this visit only */ }
}
