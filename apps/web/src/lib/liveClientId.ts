/** This browser tab: sent with changes (X-Live-Client) and timer taps, so the tab skips the live echo of its own action (no crypto.randomUUID: tablets on plain http) */
export const LIVE_CLIENT_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
