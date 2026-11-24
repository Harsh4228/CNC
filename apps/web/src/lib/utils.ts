import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { format, parseISO, isValid } from 'date-fns'
import DOMPurify from 'dompurify'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * 'YYYY-MM-DD' of a day in this browser's (the plant's) time — for date inputs and report ranges.
 * Not toISOString().slice(0, 10): that is the UTC day, which in India is still "yesterday" until 05:30.
 */
export function localDate(d: Date = new Date(), addDays = 0): string {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + addDays)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}

export function formatDate(date: string | Date | null | undefined): string {
  if (!date) return '-'
  try {
    const d = typeof date === 'string' ? parseISO(date) : date
    if (!isValid(d)) return '-'
    return format(d, 'dd MMM yyyy')
  } catch {
    return '-'
  }
}

export function formatDateTime(date: string | Date | null | undefined): string {
  if (!date) return '-'
  try {
    const d = typeof date === 'string' ? parseISO(date) : date
    if (!isValid(d)) return '-'
    return format(d, 'dd MMM yyyy HH:mm')
  } catch {
    return '-'
  }
}

export function formatCurrency(amount: number | null | undefined): string {
  if (amount == null) return '₹0'
  return `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function formatNumber(n: number | null | undefined): string {
  if (n == null) return '0'
  return n.toLocaleString('en-IN')
}

/** PCS / NOS are counted in whole pieces: shown as 200, never 200.000 (and entered without decimals). */
export function isPieceUnit(unit: string | null | undefined): boolean {
  return ['PCS', 'NOS'].includes((unit ?? '').trim().toUpperCase())
}

/**
 * Stock quantity with its unit: "200 PCS" for piece units, "12.500 KG" otherwise.
 * With a weight per piece the total weight follows: "200 PCS (4,000 kg)".
 */
export function formatQty(
  qty: number | string | null | undefined,
  unit: string | null | undefined,
  weightPerPieceKg?: number | string | null,
): string {
  const q = Number(qty ?? 0)
  const u = (unit ?? '').toUpperCase()
  if (!isPieceUnit(unit)) return `${q.toFixed(3)} ${u}`.trim()
  const base = `${Math.round(q).toLocaleString('en-IN')} ${u}`
  const w = Number(weightPerPieceKg ?? 0)
  return w > 0 ? `${base} (${(q * w).toLocaleString('en-IN', { maximumFractionDigits: 3 })} kg)` : base
}

export function getInitials(name: string): string {
  if (!name) return '?'
  return name
    .split(' ')
    .filter(Boolean)
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)
}

export function formatPercent(value: number | null | undefined): string {
  if (value == null) return '0%'
  return `${value.toFixed(1)}%`
}

export function formatDuration(minutes: number): string {
  if (!minutes) return '0m'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m}m`
  return `${h}h ${m}m`
}

export function isOverdue(date: string | Date | null | undefined): boolean {
  if (!date) return false
  try {
    const d = typeof date === 'string' ? parseISO(date) : date
    return d < new Date()
  } catch {
    return false
  }
}

export function daysUntil(date: string | Date | null | undefined): number | null {
  if (!date) return null
  try {
    const d = typeof date === 'string' ? parseISO(date) : date
    // An unparseable date is "no date" (callers check `!== null`), not NaN
    if (Number.isNaN(d.getTime())) return null
    const diff = d.getTime() - Date.now()
    return Math.ceil(diff / (1000 * 60 * 60 * 24))
  } catch {
    return null
  }
}

// ─── Security ─────────────────────────────────────────────────────────────────

/** Sanitize any user-supplied HTML to prevent XSS */
export function sanitize(html: string): string {
  return DOMPurify.sanitize(html, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] })
}

// ─── File Utilities ───────────────────────────────────────────────────────────

export function getFileUrl(filePath: string | null | undefined): string | null {
  if (!filePath) return null
  // filePath is stored relative to the server root (e.g. "uploads/uuid.pdf")
  // Derive base from VITE_API_URL by stripping /api/v1; unset (production) = this site, where /uploads is proxied
  const apiUrl = import.meta.env.VITE_API_URL || ''
  const base = apiUrl.replace(/\/api\/v\d+\/?$/, '')
  const clean = filePath.replace(/\\/g, '/').replace(/^\//, '')
  return `${base}/${clean}`
}

// ─── String Utilities ─────────────────────────────────────────────────────────

export function truncate(str: string | null | undefined, length = 60): string {
  if (!str) return ''
  return str.length > length ? `${str.slice(0, length)}…` : str
}

export function buildQueryString(params: Record<string, unknown>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
  return entries.length > 0
    ? '?' + entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&')
    : ''
}
