/**
 * Cycle time from the G-code itself — the way CAM systems and controls estimate it:
 *   cutting  = path length of G1 / G2 / G3 ÷ feed (G94 mm/min, or G95 mm/rev × spindle rpm)
 *   rapids   = G0 length ÷ the machine's rapid rate (each axis at full speed: the longest axis move decides)
 *   + dwells (G4), tool changes (M6 × tool-change time), drilling cycles (G81–G89, G73, G83: depth at feed,
 *     retract at rapid, pecks counted), program stops (M0 / M1 are not timed — the operator decides).
 * Milling (Fanuc / ISO dialect) and plain lathe G-code; lathe roughing cycles (G71–G76) and macros are reported
 * as not timed. Acceleration is not modelled, so short-move programs run a little longer on the machine.
 */

export interface CycleTimeOptions {
  /** Machine rapid rate, mm/min (typical VMC 24 000–36 000; older machines 10 000–15 000) */
  rapidMmMin: number
  /** Chip-to-chip tool change time, seconds */
  toolChangeSec: number
}

export interface ToolTime { tool: string; cutSec: number; rapidSec: number; cutLengthMm: number }

export interface CycleTimeResult {
  totalSec: number
  cuttingSec: number
  rapidSec: number
  dwellSec: number
  toolChanges: number
  toolChangeSec: number
  cutLengthMm: number
  rapidLengthMm: number
  holes: number
  perTool: ToolTime[]
  /** Things that were not (fully) timed */
  warnings: string[]
}

export const DEFAULT_CYCLE_OPTIONS: CycleTimeOptions = { rapidMmMin: 20000, toolChangeSec: 6 }

type Motion = 0 | 1 | 2 | 3
const CANNED = new Set([73, 74, 76, 81, 82, 83, 84, 85, 86, 87, 88, 89])

export function estimateCycleTime(code: string, opts: CycleTimeOptions = DEFAULT_CYCLE_OPTIONS): CycleTimeResult {
  const warnings = new Set<string>()
  const pos = { x: 0, y: 0, z: 0 }
  let absolute = true
  let inch = false
  let perRev = false
  let motion: Motion = 0
  let feed = 0
  let rpm = 0
  let canned: number | null = null
  let cannedR: number | null = null
  let cannedZ: number | null = null
  let cannedQ: number | null = null
  let returnToInitial = true
  let currentTool = 'T?'
  let pendingTool: string | null = null
  const out: CycleTimeResult = { totalSec: 0, cuttingSec: 0, rapidSec: 0, dwellSec: 0, toolChanges: 0, toolChangeSec: 0, cutLengthMm: 0, rapidLengthMm: 0, holes: 0, perTool: [], warnings: [] }
  const tools = new Map<string, ToolTime>()
  const tool = () => {
    let t = tools.get(currentTool)
    if (!t) { t = { tool: currentTool, cutSec: 0, rapidSec: 0, cutLengthMm: 0 }; tools.set(currentTool, t) }
    return t
  }
  const mm = (v: number) => (inch ? v * 25.4 : v)
  const rapid = (from: typeof pos, to: typeof pos) => {
    const dx = Math.abs(to.x - from.x), dy = Math.abs(to.y - from.y), dz = Math.abs(to.z - from.z)
    const sec = (Math.max(dx, dy, dz) / opts.rapidMmMin) * 60
    out.rapidSec += sec; out.rapidLengthMm += Math.hypot(dx, dy, dz); tool().rapidSec += sec
  }
  const cut = (length: number) => {
    const mmPerMin = perRev ? feed * rpm : feed
    if (!(mmPerMin > 0)) { if (length > 0) warnings.add(perRev && !rpm ? 'Feed per rev (G95) without spindle speed (S) — those moves are not timed' : 'Cutting moves without a feed (F) — not timed'); return }
    const sec = (length / mmPerMin) * 60
    out.cuttingSec += sec; out.cutLengthMm += length
    const t = tool(); t.cutSec += sec; t.cutLengthMm += length
  }

  const lines = code.split(/\r?\n/)
  for (const rawLine of lines) {
    // Comments ( … ) and ; … ; block delete "/" lines run normally
    const line = rawLine.replace(/\([^)]*\)/g, ' ').replace(/;.*$/, '').toUpperCase().trim()
    if (!line || line === '%') continue
    if (/#|WHILE|IF\s*\[|GOTO|G65|M98/.test(line)) { warnings.add('Macros / sub-programs (#, IF, WHILE, G65, M98) are not followed — their moves are not timed'); }
    const words = [...line.matchAll(/([A-Z])\s*([-+]?\d*\.?\d+)/g)].map(m => [m[1], Number(m[2])] as const)
    const get = (letter: string) => { const w = words.find(([l]) => l === letter); return w ? w[1] : undefined }
    const gs = words.filter(([l]) => l === 'G').map(([, v]) => v)
    const ms = words.filter(([l]) => l === 'M').map(([, v]) => v)

    for (const g of gs) {
      if (g === 90) absolute = true
      else if (g === 91) absolute = false
      else if (g === 20) inch = true
      else if (g === 21) inch = false
      else if (g === 94) perRev = false
      else if (g === 95) perRev = true
      else if (g === 98) returnToInitial = true
      else if (g === 99) returnToInitial = false
      else if (g === 80) canned = null
      else if (g === 0 || g === 1 || g === 2 || g === 3) { motion = g as Motion; canned = null }
      else if (CANNED.has(g)) canned = g
      else if (g >= 71 && g <= 76 && g !== 73 && g !== 74 && g !== 76) warnings.add(`Lathe cycle G${g} is not timed — check its time on the machine or in CAM`)
      else if (g === 4) {
        const p = get('P'), xv = get('X'), u = get('U')
        // G4 P in ms (Fanuc) or seconds when it has a decimal point; X / U in seconds
        const sec = xv ?? u ?? (p != null ? (Number.isInteger(p) && p >= 10 ? p / 1000 : p) : 0)
        out.dwellSec += sec
      }
      else if (g === 28 || g === 30 || g === 53) { /* machine moves: timed as rapids below via the coordinates */ }
    }
    const f = get('F'); if (f != null) feed = mm(f)
    const s = get('S'); if (s != null) rpm = s
    const t = get('T'); if (t != null) pendingTool = `T${String(t).padStart(2, '0')}`
    if (ms.includes(6)) {
      out.toolChanges++
      out.toolChangeSec += opts.toolChangeSec
      if (pendingTool) currentTool = pendingTool
    } else if (pendingTool && !/M6/.test(line) && gs.length === 0 && words.length === 1) {
      // A lathe "T0101" alone on its line is the turret index
      currentTool = pendingTool
    }

    // Target position
    const hasXYZ = ['X', 'Y', 'Z'].some(l => get(l) != null)
    const target = { ...pos }
    const ax = (l: 'X' | 'Y' | 'Z', key: 'x' | 'y' | 'z') => {
      const v = get(l); if (v == null) return
      target[key] = absolute ? mm(v) : pos[key] + mm(v)
    }
    if (gs.includes(4)) continue                               // G4 X is a time, not a position
    ax('X', 'x'); ax('Y', 'y'); ax('Z', 'z')
    // Lathe incremental U / W
    const u = get('U'), w = get('W')
    if (u != null && !gs.includes(4)) target.x = pos.x + mm(u)
    if (w != null) target.z = pos.z + mm(w)

    if (canned != null && (hasXYZ || gs.some(g => CANNED.has(g)))) {
      const r = get('R'); if (r != null) cannedR = absolute ? mm(r) : pos.z + mm(r)
      const z = get('Z'); if (z != null) cannedZ = absolute ? mm(z) : (cannedR ?? pos.z) + mm(z)
      const q = get('Q'); if (q != null) cannedQ = mm(Math.abs(q))
      const initialZ = pos.z
      const hole = { x: target.x, y: target.y, z: initialZ }
      rapid(pos, hole)                                        // position over the hole
      const rz = cannedR ?? initialZ
      if (cannedZ != null) {
        rapid(hole, { ...hole, z: rz })
        const depth = Math.abs(rz - cannedZ)
        if ((canned === 83 || canned === 73) && cannedQ) {
          const pecks = Math.ceil(depth / cannedQ)
          cut(depth)
          // G83 retracts to R after every peck and comes back at rapid
          if (canned === 83) for (let k = 1; k < pecks; k++) { const at = k * cannedQ; out.rapidSec += (2 * at / opts.rapidMmMin) * 60 }
        } else cut(depth)
        if (canned === 84 || canned === 74 || canned === 85 || canned === 86 || canned === 89) cut(depth)   // tapping / reaming come back at feed
        else rapid({ ...hole, z: cannedZ }, { ...hole, z: rz })
        const p = get('P'); if (p != null && (canned === 82 || canned === 89)) out.dwellSec += Number.isInteger(p) ? p / 1000 : p
        if (returnToInitial) rapid({ ...hole, z: rz }, hole)
        out.holes++
      }
      pos.x = hole.x; pos.y = hole.y; pos.z = returnToInitial ? initialZ : rz
      continue
    }

    const moved = target.x !== pos.x || target.y !== pos.y || target.z !== pos.z
    // A full circle (G2 / G3 with I / J) starts and ends at the same point: it still cuts
    const fullCircle = (motion === 2 || motion === 3) && (get('I') != null || get('J') != null)
    if (!moved && !fullCircle) continue
    if (motion === 0 || gs.some(g => g === 28 || g === 30 || g === 53)) rapid(pos, target)
    else if (motion === 1) cut(Math.hypot(target.x - pos.x, target.y - pos.y, target.z - pos.z))
    else {
      // Arc in XY (G17): radius from R or from the centre offsets I / J
      const rWord = get('R')
      const i = get('I'), j = get('J')
      const chord = Math.hypot(target.x - pos.x, target.y - pos.y)
      let radius: number | null = null
      if (rWord != null) radius = Math.abs(mm(rWord))
      else if (i != null || j != null) radius = Math.hypot(mm(i ?? 0), mm(j ?? 0))
      let length: number
      if (radius && radius > 0) {
        let sweep: number
        if (i != null || j != null) {
          const cx = pos.x + mm(i ?? 0), cy = pos.y + mm(j ?? 0)
          const a0 = Math.atan2(pos.y - cy, pos.x - cx), a1 = Math.atan2(target.y - cy, target.x - cx)
          sweep = motion === 2 ? a0 - a1 : a1 - a0
          while (sweep <= 0) sweep += 2 * Math.PI                  // full circle when start = end
        } else {
          const half = Math.min(1, chord / (2 * radius))
          sweep = 2 * Math.asin(half)
          if (rWord! < 0) sweep = 2 * Math.PI - sweep             // R negative = the long way round
        }
        length = Math.hypot(radius * sweep, target.z - pos.z)     // helix: the Z travel adds
      } else {
        length = Math.hypot(chord, target.z - pos.z)
        warnings.add('An arc without R or I/J was timed as a straight line')
      }
      cut(length)
    }
    pos.x = target.x; pos.y = target.y; pos.z = target.z
  }

  out.totalSec = out.cuttingSec + out.rapidSec + out.dwellSec + out.toolChangeSec
  out.perTool = [...tools.values()].filter(t => t.cutSec + t.rapidSec > 0)
  out.warnings = [...warnings]
  return out
}

/** "4 min 12 s" / "45 s" / "1 h 05 min" */
export function formatDuration(sec: number): string {
  const s = Math.round(sec)
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`
}
