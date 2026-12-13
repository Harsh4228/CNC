/**
 * Cycle time from the G-code itself — the way CAM systems and controls estimate it:
 *   cutting  = path length of G1 / G2 / G3 ÷ feed (G94 mm/min, or G95 mm/rev × spindle rpm)
 *   rapids   = G0 length ÷ the machine's rapid rate (each axis at full speed: the longest axis move decides)
 *   + dwells (G4), tool changes (M6 × tool-change time), drilling cycles (G81–G89, G73, G83: depth at feed,
 *     retract at rapid, pecks counted), program stops (M0 / M1 are not timed — the operator decides).
 * Milling (Fanuc / ISO, and Siemens drilling cycles CYCLE81–89) and lathe G-code: on a lathe X is a diameter, G98 /
 * G99 are feed per minute / per rev and G96 is constant surface speed. Lathe roughing cycles (G71–G76) and macros are
 * reported as not timed. Acceleration is not modelled, so short-move programs run a little longer on the machine.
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
  // A lathe program: surface speed or four-figure tool words, and no M6 tool change
  const bare = code.replace(/\([^)]*\)|;.*$/gm, ' ').toUpperCase()
  const lathe = !/(?:^|[^A-Z])M0?6(?![0-9])/m.test(bare) && (/G9[67](?![0-9])/.test(bare) || /(?:^|\s)T\d{4}(?![0-9])/m.test(bare))
  /** On a lathe X is the diameter: the tool moves half of it */
  const across = lathe ? 0.5 : 1
  let surface: number | null = null
  let maxRpm = 4000
  /** Siemens MCALL: the drilling cycle runs at every position until it is cancelled */
  let modalCycle: SiemensCycle | null = null
  let absolute = true
  let inch = false
  let perRev = lathe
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
    const dx = Math.abs(to.x - from.x) * across, dy = Math.abs(to.y - from.y), dz = Math.abs(to.z - from.z)
    const sec = (Math.max(dx, dy, dz) / opts.rapidMmMin) * 60
    out.rapidSec += sec; out.rapidLengthMm += Math.hypot(dx, dy, dz); tool().rapidSec += sec
  }
  const cut = (length: number, dia = 0) => {
    const turning = surface === null ? rpm : Math.min(maxRpm, (1000 * surface) / (Math.PI * Math.max(Math.abs(dia), 1)))
    const mmPerMin = perRev ? feed * turning : feed
    if (!(mmPerMin > 0)) { if (length > 0) warnings.add(perRev && !turning ? 'Feed per rev (G95) without spindle speed (S) — those moves are not timed' : 'Cutting moves without a feed (F) — not timed'); return }
    const sec = (length / mmPerMin) * 60
    out.cuttingSec += sec; out.cutLengthMm += length
    const t = tool(); t.cutSec += sec; t.cutLengthMm += length
  }

  /** One hole of a Siemens drilling cycle at the given position; leaves the tool on the retraction plane */
  const siemensHole = (c: SiemensCycle, x: number, y: number) => {
    const at = { x, y, z: pos.z }
    rapid(pos, at)
    const approach = c.reference + c.clearance
    rapid(at, { ...at, z: approach })
    const depth = Math.abs(approach - c.depth)
    if (c.tapFeed !== null) {
      const sec = c.tapFeed > 0 ? (2 * depth / c.tapFeed) * 60 : 0
      if (!sec) warnings.add('Tapping without a pitch or speed — not timed')
      out.cuttingSec += sec; out.cutLengthMm += 2 * depth
      const t = tool(); t.cutSec += sec; t.cutLengthMm += 2 * depth
    } else {
      cut(depth)
      // Deep-hole drilling comes out after every peck to clear the chips
      for (let k = 1; c.peck && k * c.peck < depth; k++) out.rapidSec += (2 * k * c.peck / opts.rapidMmMin) * 60
      rapid({ ...at, z: c.depth }, { ...at, z: approach })
    }
    rapid({ ...at, z: approach }, { ...at, z: c.retract })
    out.holes++
    pos.x = x; pos.y = y; pos.z = c.retract
  }

  const lines = code.split(/\r?\n/)
  for (const rawLine of lines) {
    // A Siemens cycle keeps its values in brackets, so it is read before the ( … ) comments are taken out
    const siemens = rawLine.replace(/;.*$/, '').toUpperCase()
    const call = /\bCYCLE(8[1-9])\s*\(([^)]*)\)/.exec(siemens)
    const modal = /\bMCALL\b/.test(siemens)
    const cycle = call ? siemensCycle(Number(call[1]), call[2].split(','), mm) : null
    if (modal) modalCycle = cycle
    // Comments ( … ) and ; … ; block delete "/" lines run normally
    // Siemens writes an arc radius as CR=
    const line = siemens.replace(/\bCYCLE\d+\s*\([^)]*\)|\bMCALL\b/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/\bCR\s*=\s*/g, 'R').trim()
    if (cycle && !modal) { siemensHole(cycle, pos.x, pos.y); continue }
    if (!line || line === '%') continue
    if (/#|WHILE|IF\s*\[|GOTO|G65|M98/.test(line)) { warnings.add('Macros / sub-programs (#, IF, WHILE, G65, M98) are not followed — their moves are not timed'); }
    const words = [...line.matchAll(/([A-Z])\s*([-+]?\d*\.?\d+)/g)].map(m => [m[1], Number(m[2])] as const)
    const get = (letter: string) => { const w = words.find(([l]) => l === letter); return w ? w[1] : undefined }
    const gs = words.filter(([l]) => l === 'G').map(([, v]) => v)
    const ms = words.filter(([l]) => l === 'M').map(([, v]) => v)

    let latheCycle = false
    for (const g of gs) {
      if (g === 90) absolute = true
      else if (g === 91) absolute = false
      else if (g === 20) inch = true
      else if (g === 21) inch = false
      else if (g === 94) perRev = false
      else if (g === 95) perRev = true
      else if (g === 98) { if (lathe) perRev = false; else returnToInitial = true }
      else if (g === 99) { if (lathe) perRev = true; else returnToInitial = false }
      else if (g === 80) canned = null
      else if (g === 0 || g === 1 || g === 2 || g === 3) { motion = g as Motion; canned = null }
      // Siemens: G70 / G71 are inch / metric
      else if (!lathe && g === 70) inch = true
      else if (!lathe && g === 71) inch = false
      else if (lathe && g === 96) surface = 0
      else if (lathe && g === 97) surface = null
      else if (lathe && g >= 71 && g <= 76) {
        latheCycle = true
        warnings.add(`Lathe cycle G${g} is not timed — check its time on the machine or in CAM`)
      }
      else if (CANNED.has(g)) canned = g
      else if (g === 4) {
        const p = get('P'), xv = get('X'), u = get('U')
        // G4 P in ms (Fanuc) or seconds when it has a decimal point; X / U in seconds
        const sec = xv ?? u ?? (p != null ? (Number.isInteger(p) && p >= 10 ? p / 1000 : p) : 0)
        out.dwellSec += sec
      }
      else if (g === 28 || g === 30 || g === 53) { /* machine moves: timed as rapids below via the coordinates */ }
    }
    const f = get('F'); if (f != null) feed = mm(f)
    // The other values of a lathe cycle line (depth of cut, allowance) are not moves
    if (latheCycle) continue
    const s = get('S')
    // G50 S / G92 S: the highest spindle speed, not a move
    const speedLimit = lathe && s != null && (gs.includes(50) || gs.includes(92))
    if (speedLimit) { maxRpm = s; continue }
    if (s != null) {
      if (surface === null) rpm = s
      else surface = inch ? s * 0.3048 : s
    }
    const t = get('T')
    if (t != null) {
      pendingTool = `T${String(t).padStart(2, '0')}`
      // A lathe indexes the turret on the T word itself
      if (lathe && pendingTool !== currentTool) { out.toolChanges++; out.toolChangeSec += opts.toolChangeSec; currentTool = pendingTool }
    }
    if (ms.includes(6)) {
      out.toolChanges++
      out.toolChangeSec += opts.toolChangeSec
      if (pendingTool) currentTool = pendingTool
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

    if (modalCycle && (get('X') != null || get('Y') != null)) { siemensHole(modalCycle, target.x, target.y); continue }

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
    else if (motion === 1) cut(Math.hypot((target.x - pos.x) * across, target.y - pos.y, target.z - pos.z), (pos.x + target.x) / 2)
    else {
      // Arc in XY (G17): radius from R or from the centre offsets I / J. A lathe arc is in XZ with R or I / K
      const rWord = get('R')
      const i = get('I'), j = get(lathe ? 'K' : 'J')
      const chord = lathe ? Math.hypot((target.x - pos.x) / 2, target.z - pos.z) : Math.hypot(target.x - pos.x, target.y - pos.y)
      let radius: number | null = null
      if (rWord != null) radius = Math.abs(mm(rWord))
      else if (i != null || j != null) radius = Math.hypot(mm(i ?? 0), mm(j ?? 0))
      let length: number
      if (radius && radius > 0) {
        let sweep: number
        if (!lathe && (i != null || j != null)) {
          const cx = pos.x + mm(i ?? 0), cy = pos.y + mm(j ?? 0)
          const a0 = Math.atan2(pos.y - cy, pos.x - cx), a1 = Math.atan2(target.y - cy, target.x - cx)
          sweep = motion === 2 ? a0 - a1 : a1 - a0
          while (sweep <= 0) sweep += 2 * Math.PI                  // full circle when start = end
        } else {
          const half = Math.min(1, chord / (2 * radius))
          sweep = 2 * Math.asin(half)
          if (rWord! < 0) sweep = 2 * Math.PI - sweep             // R negative = the long way round
        }
        length = lathe ? radius * sweep : Math.hypot(radius * sweep, target.z - pos.z)     // helix: the Z travel adds
      } else {
        length = lathe ? chord : Math.hypot(chord, target.z - pos.z)
        warnings.add('An arc without R or I/J was timed as a straight line')
      }
      cut(length, (pos.x + target.x) / 2)
    }
    pos.x = target.x; pos.y = target.y; pos.z = target.z
  }

  out.totalSec = out.cuttingSec + out.rapidSec + out.dwellSec + out.toolChangeSec
  out.perTool = [...tools.values()].filter(t => t.cutSec + t.rapidSec > 0)
  out.warnings = [...warnings]
  return out
}

interface SiemensCycle { retract: number; reference: number; clearance: number; depth: number; peck: number; tapFeed: number | null }

/** CYCLE81/82 (RTP,RFP,SDIS,DP,DPR), 83 (…,FDEP,FDPR,…,VARI), 84 / 840 (…,MPIT,PIT,POSS,SST,…) */
function siemensCycle(no: number, args: string[], mm: (v: number) => number): SiemensCycle {
  const at = (i: number) => { const v = Number.parseFloat(args[i] ?? ''); return Number.isFinite(v) ? v : null }
  const reference = mm(at(1) ?? 0)
  const depth = at(3) !== null ? mm(at(3)!) : reference - mm(Math.abs(at(4) ?? 0))
  let tapFeed: number | null = null
  if (no === 84) {
    // With a UNC / UNF thread the pitch value is threads per inch
    const tpi = args.some(a => /"UN[CF]/.test(a))
    const pit = Math.abs(at(8) ?? at(7) ?? 0)
    tapFeed = (tpi && pit ? 25.4 / pit : mm(pit)) * (at(10) ?? 0)
  }
  return {
    retract: mm(at(0) ?? 0), reference, clearance: mm(Math.abs(at(2) ?? 0)), depth, tapFeed,
    peck: no === 83 && at(11) === 1 ? mm(Math.abs(at(6) ?? 0)) : 0,
  }
}

/** "4 min 12 s" / "45 s" / "1 h 05 min" */
export function formatDuration(sec: number): string {
  const s = Math.round(sec)
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`
}
