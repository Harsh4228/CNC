// Reads a generated milling program (Fanuc text, or Siemens plain moves) and works out, from its own moves:
//  - the cutting minutes of each tool (for tool life), and
//  - the cycle time from the machine's limits: feed capped at the machine's maximum, rapids at the rapid rate, a fixed time
//    for each tool change, and dwells.
// It reads only the program text this module wrote (G00 G01 G02 G03 with X Y Z I J F, and the canned cycles G73 G74 G76
// G81-G89 with X Y Z R Q P F). A Siemens CYCLE call, or anything else it does not read, is counted and reported, never guessed.
import { round3 } from './features'

export interface MachineLimits {
  /** Highest cutting feed the machine can do, mm/min */
  maxFeed: number
  /** Rapid traverse, mm/min */
  rapidRate: number
  /** Time for one tool change, seconds */
  toolChangeSec: number
}

export interface ToolTime { toolNo: number; cutMin: number; rapidMin: number }
export interface CodeTime {
  perTool: ToolTime[]
  cutMin: number
  rapidMin: number
  changeMin: number
  dwellMin: number
  totalMin: number
  changes: number
  /** Lines with a cycle or move this reader does not understand: their time is not in the totals */
  unread: number
}

const words = (line: string) => {
  const text = line.replace(/\([^)]*\)/g, ' ').replace(/;.*$/, '')
  return [...text.matchAll(/([A-Z])\s*(-?\d*\.?\d+|-?\d+\.)/g)].map(m => [m[1], Number(m[2])] as const)
}

/** `startZ`: where the tool stands when the program starts (the safe height); `limits` left out: feed and rapids are taken as written, rapids cost nothing */
export function readCodeTime(code: string, startZ: number, limits?: MachineLimits): CodeTime {
  const per = new Map<number, ToolTime>()
  let tool = 0, cutMin = 0, rapidMin = 0, dwellMin = 0, changes = 0, unread = 0
  let x = 0, y = 0, z = startZ, feed = 0, mode = 0, skipAbsolute = false
  const slot = () => { let t = per.get(tool); if (!t) per.set(tool, t = { toolNo: tool, cutMin: 0, rapidMin: 0 }); return t }
  const cut = (mm: number) => {
    if (mm <= 0) return
    const f = limits ? Math.min(feed, limits.maxFeed) : feed
    if (f <= 0) { unread++; return }
    cutMin += mm / f; slot().cutMin += mm / f
  }
  const rapid = (mm: number) => {
    if (!limits || mm <= 0) return
    rapidMin += mm / limits.rapidRate; slot().rapidMin += mm / limits.rapidRate
  }

  for (const line of code.split('\n')) {
    if (/^\s*CYCLE\d+/.test(line)) { unread++; continue }
    const w = words(line)
    if (!w.length) continue
    const get = (k: string) => w.find(([l]) => l === k)?.[1]
    const gs = w.filter(([l]) => l === 'G').map(([, v]) => v)
    const ms = w.filter(([l]) => l === 'M').map(([, v]) => v)
    const t = get('T')
    if (t !== undefined && ms.some(m => m === 6)) { tool = t; changes++ }
    if (gs.includes(28)) { skipAbsolute = true; continue }
    if (gs.includes(90) && skipAbsolute) { skipAbsolute = false }
    if (gs.includes(91)) continue
    if (get('F') !== undefined) feed = get('F')!
    if (gs.includes(4)) { dwellMin += get('P') !== undefined ? get('P')! / 60000 : (get('X') ?? 0) / 60; continue }
    const nx = get('X') ?? x, ny = get('Y') ?? y, nz = get('Z') ?? z

    const cycle = gs.find(g => g === 73 || g === 74 || g === 76 || (g >= 81 && g <= 89))
    if (gs.includes(80)) { mode = 0 }
    if (cycle !== undefined) {
      const r = get('R'), zEnd = get('Z')
      if (r === undefined || zEnd === undefined) { unread++; continue }
      const start = z // G98: back to where the tool stood
      const depth = Math.abs(r - zEnd), q = get('Q') ?? 0, ms2 = cycle === 82 || cycle === 76 || cycle === 89 ? (get('P') ?? 0) : 0
      rapid(Math.hypot(nx - x, ny - y))
      if (cycle === 87) {
        // The bar goes down to R through the small hole, cuts up to Z, and comes back to the start height
        rapid(Math.abs(start - r)); cut(depth); rapid(Math.abs(start - zEnd))
      } else {
        rapid(Math.abs(start - r))
        cut(depth * (cycle === 84 || cycle === 74 || cycle === 85 || cycle === 89 ? 2 : 1))
        if (cycle === 83 && q > 0) {
          // After every peck the tool leaves the hole and comes back down to the last depth
          for (let d = q; ; d += q) { const k = Math.min(d, depth); rapid(k + (d < depth ? k : 0)); if (d >= depth) break }
        } else rapid(Math.abs(zEnd - start))
        if (cycle === 83 && q <= 0) unread++
      }
      dwellMin += ms2 / 60000
      x = nx; y = ny; z = start; mode = 0
      continue
    }
    const g = gs.find(v => v >= 0 && v <= 3)
    if (g !== undefined) mode = g
    else if (get('X') === undefined && get('Y') === undefined && get('Z') === undefined) continue
    if (mode === 0) rapid(Math.hypot(nx - x, ny - y, nz - z))
    else if (mode === 1) cut(Math.hypot(nx - x, ny - y, nz - z))
    else if (mode === 2 || mode === 3) {
      const i = get('I') ?? 0, j = get('J') ?? 0, r = Math.hypot(i, j)
      const cx = x + i, cy = y + j, ccw = mode === 3
      let turn = Math.atan2(ny - cy, nx - cx) - Math.atan2(y - cy, x - cx)
      turn = ((ccw ? turn : -turn) + 4 * Math.PI) % (2 * Math.PI)
      if (Math.hypot(nx - x, ny - y) < 1e-6) turn = 2 * Math.PI
      cut(Math.hypot(r * turn, nz - z))
    }
    x = nx; y = ny; z = nz
  }
  const changeMin = limits ? changes * limits.toolChangeSec / 60 : 0
  return {
    perTool: [...per.values()].filter(t => t.toolNo > 0).map(t => ({ toolNo: t.toolNo, cutMin: round3(t.cutMin), rapidMin: round3(t.rapidMin) })),
    cutMin: round3(cutMin), rapidMin: round3(rapidMin), changeMin: round3(changeMin), dwellMin: round3(dwellMin),
    totalMin: round3(cutMin + rapidMin + changeMin + dwellMin), changes, unread,
  }
}

export interface ToolUse { toolNo: number; cutMin: number; lifeMin: number | null; usedMin: number; level: 'ok' | 'near' | 'over' | 'unknown'; text: string }

/** Cutting minutes per tool number over all the programs of a job */
export function cuttingByTool(times: CodeTime[]): Map<number, number> {
  const m = new Map<number, number>()
  for (const t of times) for (const p of t.perTool) m.set(p.toolNo, round3((m.get(p.toolNo) ?? 0) + p.cutMin))
  return m
}

/**
 * Cutting minutes of each tool against the life of the library tool it is. `life` is by tool number: the life in
 * minutes (the library's value) and the minutes the tool has already cut, when the shop knows them. A tool whose life
 * is not known is listed without a warning.
 */
export function toolUse(cutting: Map<number, number>, life: Record<number, { lifeMin?: number | null; usedMin?: number }> = {}): ToolUse[] {
  return [...cutting.entries()].sort((a, b) => a[0] - b[0]).map(([toolNo, cutMin]) => {
    const lifeMin = life[toolNo]?.lifeMin ?? null, usedMin = life[toolNo]?.usedMin ?? 0
    if (!lifeMin) return { toolNo, cutMin, lifeMin: null, usedMin, level: 'unknown', text: `T${toolNo} cuts ${cutMin} min in this program. No tool life is saved for it in the tool library.` }
    const left = round3(lifeMin - usedMin)
    if (cutMin > left + 1e-9) return { toolNo, cutMin, lifeMin, usedMin, level: 'over', text: `T${toolNo} cuts ${cutMin} min in this program but has only ${Math.max(0, left)} min of its ${lifeMin} min life left. Fit a new tool or a new edge before the run, or split the work.` }
    if (cutMin > 0.8 * left) return { toolNo, cutMin, lifeMin, usedMin, level: 'near', text: `T${toolNo} cuts ${cutMin} min of the ${left} min of life it has left. It will be nearly worn out at the end.` }
    return { toolNo, cutMin, lifeMin, usedMin, level: 'ok', text: `T${toolNo} cuts ${cutMin} min of the ${left} min of life it has left.` }
  })
}
