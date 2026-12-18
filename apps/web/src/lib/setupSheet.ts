// The data of the setter's setup sheet with pictures, as plain functions (no React, no three.js): tool rows joined from the
// setup plan, the CAM tool library and the cycle-time estimate; totals; warnings; the camera directions of the pictures.
// What is not known is left empty and shown as "—", never guessed.

import type { V3 } from './ncSim'
import type { Frame } from './ncSimWorld'

/** A tool of the approved setup plan (lib: SetupSheetView) */
export interface SheetPlanTool { toolNo: string; description: string; holder: string | null; stickOutMm: number | null; notes: string | null }
/** The fields of a CAM tool library tool the sheet uses */
export interface SheetLibTool {
  toolNumber: number | null; name: string; diameterMm: string | number | null; stickOutMm: string | number | null; holderName: string | null
}
/** Per tool time from the cycle-time estimate (lib/gcodeTime) */
export interface SheetToolTime { tool: string; cutSec: number; rapidSec: number }

export interface SheetToolRow {
  /** The tool number as a number, null when the plan's text has none */
  toolNo: number | null
  /** As written in the plan or program, e.g. "T3" */
  label: string
  description: string
  diameterMm: number | null
  stickOutMm: number | null
  holder: string | null
  cutSec: number
  totalSec: number
  notes: string | null
  /** In the program but not in the plan / the plan has it but the program never uses it */
  flag: 'NOT_IN_PLAN' | 'NOT_USED' | null
}

/** "T3", "T03", "3", "T0303" (lathe: tool and offset) → 3. Anything without digits → null */
export function toolNumber(text: string | number | null | undefined): number | null {
  if (text == null) return null
  const digits = /\d+/.exec(String(text))?.[0]
  if (!digits) return null
  const s = String(text).trim()
  const n = digits.length === 4 && /^T/i.test(s) ? Number(digits.slice(0, 2)) : Number(digits)
  return Number.isFinite(n) ? n : null
}

const num = (v: string | number | null | undefined): number | null => {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** A diameter written in a tool's description ("D10", "Ø6.5", "10 MM") */
export function diameterFromText(text: string): number | null {
  const m = /(?:\bD|Ø|DIA\.?\s*)\s*(\d+(?:\.\d+)?)/i.exec(text) ?? /(\d+(?:\.\d+)?)\s*MM\b/i.exec(text)
  const v = m ? Number(m[1]) : NaN
  return Number.isFinite(v) && v >= 0.3 && v <= 250 ? v : null
}

/**
 * One row per tool, in tool number order (tools without a number last, in the order given). The plan wins for stick-out,
 * holder and description; the library fills what the plan leaves out (by tool number); the diameter is the library's, else
 * read from the description. Tools used by the program but missing from the plan are added and flagged.
 */
export function buildToolRows(plan: SheetPlanTool[], lib: SheetLibTool[], times: SheetToolTime[]): SheetToolRow[] {
  const timeBy = new Map<number | string, SheetToolTime>()
  for (const t of times) timeBy.set(toolNumber(t.tool) ?? t.tool, t)
  const libBy = new Map<number, SheetLibTool>()
  for (const l of lib) if (l.toolNumber != null && !libBy.has(l.toolNumber)) libBy.set(l.toolNumber, l)

  const seen = new Set<number | string>()
  const rows: SheetToolRow[] = []
  const make = (label: string, p: SheetPlanTool | null): SheetToolRow => {
    const no = toolNumber(label)
    const l = no != null ? libBy.get(no) : undefined
    const time = timeBy.get(no ?? label)
    const description = p?.description || l?.name || ''
    return {
      toolNo: no, label, description,
      diameterMm: num(l?.diameterMm) ?? diameterFromText(description),
      stickOutMm: p?.stickOutMm ?? num(l?.stickOutMm),
      holder: p?.holder || l?.holderName || null,
      cutSec: time?.cutSec ?? 0,
      totalSec: (time?.cutSec ?? 0) + (time?.rapidSec ?? 0),
      notes: p?.notes ?? null,
      flag: p ? (time ? null : 'NOT_USED') : 'NOT_IN_PLAN',
    }
  }
  for (const p of plan) {
    const key = toolNumber(p.toolNo) ?? p.toolNo
    if (seen.has(key)) continue                              // the same tool listed twice in one setup: once on the sheet
    seen.add(key)
    rows.push(make(p.toolNo, p))
  }
  for (const t of times) {
    const key = toolNumber(t.tool) ?? t.tool
    if (seen.has(key) || t.tool === 'T?') continue
    seen.add(key)
    rows.push(make(t.tool, null))
  }
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (a.r.toolNo ?? Infinity) - (b.r.toolNo ?? Infinity) || a.i - b.i)
    .map(x => x.r)
}

export interface SheetTotals { tools: number; cutSec: number; totalSec: number; notInPlan: number; notUsed: number }
export function sheetTotals(rows: SheetToolRow[], programSec?: number | null): SheetTotals {
  const cutSec = rows.reduce((s, r) => s + r.cutSec, 0)
  const toolSum = rows.reduce((s, r) => s + r.totalSec, 0)
  return {
    tools: rows.length, cutSec,
    // The program's own total (it includes tool changes and dwells) when given; else what the tools add up to
    totalSec: programSec != null && programSec > 0 ? programSec : toolSum,
    notInPlan: rows.filter(r => r.flag === 'NOT_IN_PLAN').length,
    notUsed: rows.filter(r => r.flag === 'NOT_USED').length,
  }
}

/** Warnings for the sheet: errors first, then warnings, then notes; same text once */
export function collectWarnings(items: { severity: 'error' | 'warning' | 'info'; text: string; line?: number }[]): { severity: string; text: string; line?: number }[] {
  const rank = { error: 0, warning: 1, info: 2 } as const
  const seen = new Set<string>()
  return items
    .map((x, i) => ({ x, i }))
    .sort((a, b) => rank[a.x.severity] - rank[b.x.severity] || a.i - b.i)
    .map(o => o.x)
    .filter(x => { if (seen.has(x.text)) return false; seen.add(x.text); return true })
}

/** m:ss, or h:mm:ss from an hour */
export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  const two = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`
}

// ── Pictures ────────────────────────────────────────────────────────────────
export type SheetView = 'ISO' | 'TOP' | 'FRONT' | 'RIGHT'
export const SHEET_VIEWS: { value: SheetView; label: string }[] = [
  { value: 'ISO', label: 'Isometric' }, { value: 'TOP', label: 'Top (tool side)' }, { value: 'FRONT', label: 'Front' }, { value: 'RIGHT', label: 'Right' },
]

const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const comb = (f: Frame, cu: number, cv: number, cd: number): V3 => norm([
  f.u[0] * cu + f.v[0] * cv + f.d[0] * cd, f.u[1] * cu + f.v[1] * cv + f.d[1] * cd, f.u[2] * cu + f.v[2] * cv + f.d[2] * cd,
])

/** Where the camera sits (unit direction from the part's centre) and which way is up, in model coordinates, from the work frame (d = towards the tool) */
export function viewDirection(view: SheetView, f: Frame): { dir: V3; up: V3 } {
  switch (view) {
    case 'TOP': return { dir: comb(f, 0, 0, 1), up: comb(f, 0, 1, 0) }
    case 'FRONT': return { dir: comb(f, 0, -1, 0), up: comb(f, 0, 0, 1) }
    case 'RIGHT': return { dir: comb(f, 1, 0, 0), up: comb(f, 0, 0, 1) }
    default: return { dir: comb(f, 1, -1, 0.9), up: comb(f, 0, 0, 1) }
  }
}

/** The 12 edges of a local box as pairs of corner indexes (corner i: bit0 = x high, bit1 = y high, bit2 = z high) */
export const BOX_EDGES: [number, number][] = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]
export function boxCorners(lo: V3, hi: V3): V3[] {
  return Array.from({ length: 8 }, (_, i): V3 => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]])
}

/** The size of the pictures (pixels), fixed so the sheet looks the same on every screen */
export const PICTURE_SIZE = { w: 1200, h: 800 }
