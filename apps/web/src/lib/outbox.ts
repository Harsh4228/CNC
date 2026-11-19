/**
 * The operator tablet's outbox: shop-floor Wi-Fi drops, the work must not. Each operator action (timer tap, piece
 * result, start pieces, pause, resume) is written to this device first (IndexedDB), then sent in order with an
 * Idempotency-Key. When the network is down the action waits and is sent by itself when it is back — also after the
 * tablet reloads. The server does each key once (api middleware/idempotency.ts), so a reply lost on the way can be
 * sent again safely, and keeps the operator's tap time (tasks: clientAt, up to 12 h back).
 *
 * Only actions are stored — never tokens or passwords. Each entry belongs to one company + user and is sent only
 * while that user is signed in.
 */
import { useSyncExternalStore } from 'react'
import api from '@/lib/api'
import { useAuthStore } from '@/stores/auth.store'
import { getCompanyCode } from '@/lib/company'

export interface OutboxEntry {
  key: string
  url: string
  body: Record<string, unknown>
  /** What the operator did, for the banner ("Piece 12 OK", "Setup timer") */
  label: string
  taskId: string | null
  company: string
  userId: string
  createdAt: number
  attempts: number
}
export interface OutboxFailure { key: string; label: string; message: string; at: number }

/** Returned instead of the server's answer when the action was saved on the tablet to send later */
export const QUEUED = Object.freeze({ queued: true as const })
export type Queued = typeof QUEUED
export const isQueued = (v: unknown): v is Queued => !!v && typeof v === 'object' && (v as { queued?: unknown }).queued === true

const DB_NAME = 'spindleiq-outbox'
const STORE = 'actions'

// ── IndexedDB (memory fallback: private mode, tests) ─────────────────────────
let dbPromise: Promise<IDBDatabase | null> | null = null
const openDb = (): Promise<IDBDatabase | null> => {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'key' }) }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch { resolve(null) }
  })
  return dbPromise
}
const memory = new Map<string, OutboxEntry>()
const tx = async (mode: IDBTransactionMode, fn: (s: IDBObjectStore) => void) => {
  const db = await openDb()
  if (!db) return false
  return new Promise<boolean>((resolve) => {
    try {
      const t = db.transaction(STORE, mode)
      fn(t.objectStore(STORE))
      t.oncomplete = () => resolve(true)
      t.onerror = () => resolve(false)
    } catch { resolve(false) }
  })
}
const putEntry = async (e: OutboxEntry) => { memory.set(e.key, e); await tx('readwrite', s => s.put(e)) }
const deleteEntry = async (key: string) => { memory.delete(key); await tx('readwrite', s => s.delete(key)) }
const loadEntries = async (): Promise<OutboxEntry[]> => {
  const db = await openDb()
  if (!db) return [...memory.values()]
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll()
      req.onsuccess = () => {
        for (const e of req.result as OutboxEntry[]) memory.set(e.key, e)
        resolve([...memory.values()])
      }
      req.onerror = () => resolve([...memory.values()])
    } catch { resolve([...memory.values()]) }
  })
}

// ── State for the banner ────────────────────────────────────────────────────
interface OutboxState { pending: OutboxEntry[]; failures: OutboxFailure[]; sending: boolean }
let state: OutboxState = { pending: [], failures: [], sending: false }
const listeners = new Set<() => void>()
const emit = (next: Partial<OutboxState>) => { state = { ...state, ...next }; listeners.forEach(l => l()) }
const mine = (e: OutboxEntry) => {
  const user = useAuthStore.getState().user as { id?: string } | null
  return !!user?.id && e.userId === user.id && e.company === (getCompanyCode() ?? '')
}
const refreshPending = () => emit({ pending: [...memory.values()].filter(mine).sort((a, b) => a.createdAt - b.createdAt) })

/** The outbox of the signed-in operator, for the banner */
export function useOutbox(): OutboxState {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l) },
    () => state,
    () => state,
  )
}
export const dismissFailures = () => emit({ failures: [] })

// ── Sending ─────────────────────────────────────────────────────────────────
const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 8)}`

type SendResult = { ok: true; data: unknown } | { ok: false; retry: true } | { ok: false; retry: false; message: string }
const send = async (e: OutboxEntry): Promise<SendResult> => {
  try {
    const r = await api.post(e.url, e.body, { headers: { 'Idempotency-Key': e.key }, timeout: 15_000, 'axios-retry': { retries: 0 } } as never)
    return { ok: true, data: r.data }
  } catch (err: any) {
    const status: number | undefined = err?.response?.status
    // No answer (network, timeout), server trouble, or the first send still running: keep it and try again
    if (!status || status >= 500 || status === 429 || err?.response?.data?.code === 'IDEMPOTENT_IN_PROGRESS') return { ok: false, retry: true }
    // Signed out / session ended: keep it until the operator signs in again
    if (status === 401) return { ok: false, retry: true }
    return { ok: false, retry: false, message: err?.response?.data?.message ?? err?.message ?? 'Not saved' }
  }
}

let flushing: Promise<void> | null = null
/** A send was asked for while a round was running (the network may be back): run another round right after */
let again = false
let retryTimer: ReturnType<typeof setTimeout> | undefined
let backoff = 2_000
const afterChange: Array<(taskId: string | null) => void> = []
/** Called after queued actions reached the server (the task screen reloads what it shows) */
export const onOutboxDelivered = (fn: (taskId: string | null) => void) => { afterChange.push(fn); return () => { const i = afterChange.indexOf(fn); if (i >= 0) afterChange.splice(i, 1) } }

/** Sends the waiting actions of the signed-in operator, oldest first; stops at the first one the network refuses */
export function flushOutbox(): Promise<void> {
  if (flushing) { again = true; return flushing.then(() => (again ? flushOutbox() : undefined)) }
  again = false
  flushing = (async () => {
    // Yield first: an empty outbox would otherwise finish (and clear `flushing`) before `flushing` is even set
    await Promise.resolve()
    emit({ sending: true })
    const delivered = new Set<string | null>()
    try {
      for (;;) {
        const next = [...memory.values()].filter(mine).sort((a, b) => a.createdAt - b.createdAt)[0]
        if (!next) { backoff = 2_000; break }
        const r = await send(next)
        if (r.ok) { await deleteEntry(next.key); delivered.add(next.taskId); refreshPending(); continue }
        if (r.retry) {
          await putEntry({ ...next, attempts: next.attempts + 1 })
          clearTimeout(retryTimer)
          retryTimer = setTimeout(() => { void flushOutbox() }, backoff)
          backoff = Math.min(backoff * 2, 30_000)
          break
        }
        // The server refused it for a business reason (task finished meanwhile…): drop it and say so
        await deleteEntry(next.key)
        delivered.add(next.taskId)
        emit({ failures: [...state.failures, { key: next.key, label: next.label, message: r.message, at: Date.now() }].slice(-10) })
        refreshPending()
      }
    } finally {
      flushing = null
      emit({ sending: false })
      refreshPending()
      if (delivered.size) for (const fn of afterChange) for (const t of delivered) fn(t)
    }
  })()
  return flushing
}

/**
 * An operator action: saved on the tablet, then sent. Resolves with the server's answer when it got through at once,
 * with QUEUED when it waits for the network (or behind earlier waiting actions — the order is kept), and rejects
 * when the server refused it (a business error to show).
 */
export async function sendOperatorAction<T>(url: string, body: Record<string, unknown>, meta: { label: string; taskId?: string | null }): Promise<T | Queued> {
  const user = useAuthStore.getState().user as { id?: string } | null
  const entry: OutboxEntry = {
    key: newKey(), url, body, label: meta.label, taskId: meta.taskId ?? null,
    company: getCompanyCode() ?? '', userId: user?.id ?? '', createdAt: Date.now(), attempts: 0,
  }
  await loadOnce()
  const waiting = [...memory.values()].some(mine)
  await putEntry(entry)
  refreshPending()
  if (waiting || flushing) { void flushOutbox(); return QUEUED }
  const r = await send(entry)
  if (r.ok) { await deleteEntry(entry.key); refreshPending(); return r.data as T }
  if (r.retry) {
    await putEntry({ ...entry, attempts: 1 })
    clearTimeout(retryTimer)
    retryTimer = setTimeout(() => { void flushOutbox() }, backoff)
    return QUEUED
  }
  await deleteEntry(entry.key)
  refreshPending()
  throw Object.assign(new Error(r.message), { response: { data: { message: r.message } } })
}

let loaded: Promise<void> | null = null
const loadOnce = () => (loaded ??= loadEntries().then(() => refreshPending()))

/** Starts the outbox: loads what a previous visit left, and sends it whenever the network comes back */
export function startOutbox() {
  if (typeof window === 'undefined') return
  void loadOnce().then(() => flushOutbox())
  window.addEventListener('online', () => { backoff = 2_000; void flushOutbox() })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void flushOutbox() })
  setInterval(() => { if ([...memory.values()].some(mine)) void flushOutbox() }, 20_000)
  useAuthStore.subscribe(() => { refreshPending(); void flushOutbox() })
}
