// Cycle time and cutting minutes of each tool, read back from the LATHE program text this module wrote (like
// codeTime.ts does for milling). X is a diameter. G99 feed is mm per revolution, G98 mm per minute; the spindle is
// G97 (rpm) or G96 (cutting speed, rpm worked out from the diameter the tool is at, held to G50 / G92 S).
// Roughing cycles G71 / G72 and the thread cycle G76 are ESTIMATES (the control's own pass plan is not published in
// the program): the result counts them in `estimated`. Pure functions, no database.
import type { CodeTime, MachineLimits } from './codeTime'

const round3 = (v: number) => Math.round(v * 1000) / 1000
const words = (line: string) => {
  const text = line.replace(/\([^)]*\)/g, ' ').replace(/;.*$/, '')
  return [...text.matchAll(/([A-Z])\s*(-?\d*\.?\d+|-?\d+\.)/g)].map(m => [m[1], Number(m[2])] as const)
}

export interface LatheTime extends CodeTime { /** Cycles whose time is an estimate (G71, G72, G76) */ estimated: number }

interface Pt { x: number; z: number }

/** `limits.rapidRate` is mm per minute; `toolChangeSec` per T word that changes the tool. Left out: rapids cost nothing. */
export function readLatheTime(code: string, limits?: MachineLimits): LatheTime {
  const per = new Map<number, { toolNo: number; cutMin: number; rapidMin: number }>()
  let tool = 0, cutMin = 0, rapidMin = 0, dwellMin = 0, changes = 0, unread = 0, estimated = 0
  let x = 0, z = 0, feed = 0, perRev = true, mode = 0, css = false, speed = 0, maxRpm = Infinity
  const slot = () => { let t = per.get(tool); if (!t) per.set(tool, t = { toolNo: tool, cutMin: 0, rapidMin: 0 }); return t }
  const rpmAt = (dia: number) => (css ? Math.min(maxRpm, (1000 * speed) / (Math.PI * Math.max(dia, 1))) : speed)
  /** minutes to cut `mm` of path at diameter `dia` */
  const cutAt = (mm: number, dia: number) => {
    if (mm <= 0) return
    let f = perRev ? feed * rpmAt(dia) : feed
    if (limits) f = Math.min(f, limits.maxFeed)
    if (!(f > 0)) { unread++; return }
    cutMin += mm / f; slot().cutMin += mm / f
  }
  const rapid = (mm: number) => { if (limits && mm > 0) { rapidMin += mm / limits.rapidRate; slot().rapidMin += mm / limits.rapidRate } }

  const lines = code.split('\n')
  // Profile blocks of a G71 / G72 cycle, by sequence number, so the cycle can be estimated from them
  const profile = (p: number, q: number): Pt[] => {
    const pts: Pt[] = []
    let on = false, px = x, pz = z
    for (const line of lines) {
      const n = words(line).find(([l]) => l === 'N')?.[1]
      if (n === p) on = true
      if (on) {
        const w = words(line)
        const nx = w.find(([l]) => l === 'X')?.[1], nz = w.find(([l]) => l === 'Z')?.[1]
        if (nx !== undefined) px = nx
        if (nz !== undefined) pz = nz
        if (nx !== undefined || nz !== undefined) pts.push({ x: px, z: pz })
      }
      if (n === q) break
    }
    return pts
  }

  for (let i = 0; i < lines.length; i++) {
    const w = words(lines[i])
    if (!w.length) continue
    const get = (k: string) => w.find(([l]) => l === k)?.[1]
    const gs = w.filter(([l]) => l === 'G').map(([, v]) => v)
    const t = get('T')
    if (t !== undefined && !gs.length) { const no = t >= 100 ? Math.floor(t / 100) : t; if (no !== tool) { tool = no; changes++ } }
    if (gs.includes(50) || gs.includes(92)) { const s = get('S'); if (s !== undefined) maxRpm = s; continue }
    if (gs.includes(28) || gs.includes(53)) continue
    if (gs.includes(99)) perRev = true
    if (gs.includes(98)) perRev = false
    const s = get('S')
    if (gs.includes(96)) { css = true; if (s !== undefined) speed = s } else if (gs.includes(97)) { css = false; if (s !== undefined) speed = s } else if (s !== undefined) speed = s
    if (gs.includes(4)) { dwellMin += get('P') !== undefined ? get('P')! / 60000 : (get('X') ?? 0) / 60; continue }

    const isCycle = gs.find(g => g === 70 || g === 71 || g === 72 || g === 74 || g === 76)
    if (isCycle === 71 || isCycle === 72) {
      const p = get('P'), q = get('Q')
      if (p === undefined || q === undefined) {
        // The first line of the pair (U / R only): its depth is read by the second line
        continue
      }
      // The depth of cut sits on the line before: G71 U<depth> R<retract>
      const prev = words(lines[i - 1] ?? '')
      const depth = prev.find(([l]) => l === 'U' || l === 'W')?.[1] ?? 0
      const f = get('F'); if (f !== undefined) feed = f
      const pts = profile(p, q)
      const sx = x, sz = z
      if (pts.length < 2 || depth <= 0) { unread++; continue }
      // Area of metal between the cycle start line and the profile, divided by the depth of cut = path length
      let area = 0
      for (let k = 1; k < pts.length; k++) {
        const a = pts[k - 1], b = pts[k]
        if (isCycle === 71) area += Math.max(0, (sx - (a.x + b.x)) / 2 / 2) * Math.abs(b.z - a.z)
        else area += Math.max(0, sz - (a.z + b.z) / 2) * Math.abs(b.x - a.x) / 2
      }
      const meanDia = (sx + Math.min(...pts.map(pt => pt.x))) / 2
      cutAt(area / depth, meanDia); estimated++
      // Fanuc continues after the profile blocks
      const end = lines.findIndex(l => words(l).find(([k]) => k === 'N')?.[1] === q)
      if (end > i) i = end
      continue
    }
    if (isCycle === 70) {
      const p = get('P'), q = get('Q')
      const pts = p !== undefined && q !== undefined ? profile(p, q) : []
      if (pts.length < 2) { unread++; continue }
      for (let k = 1; k < pts.length; k++) cutAt(Math.hypot((pts[k].x - pts[k - 1].x) / 2, pts[k].z - pts[k - 1].z), (pts[k].x + pts[k - 1].x) / 2)
      continue
    }
    if (isCycle === 76 && get('X') !== undefined) {
      // Two-line form: G76 P.. Q.. R.. then G76 X Z P(height, 0.001 mm) Q(first depth, 0.001 mm) F(pitch)
      const height = (get('P') ?? 0) / 1000, first = (get('Q') ?? 0) / 1000, pitch = get('F') ?? 0, len = Math.abs((get('Z') ?? z) - z)
      if (!(height > 0) || !(first > 0) || !(pitch > 0)) { unread++; continue }
      const passes = Math.max(1, Math.ceil((height / first) ** 2))
      feed = pitch; perRev = true
      cutAt(passes * len, get('X')!); estimated++
      continue
    }
    if (isCycle === 74 && get('Z') !== undefined) {
      const f = get('F'); if (f !== undefined) feed = f
      cutAt(Math.abs(get('Z')! - z), 0); continue
    }
    if (isCycle === 74 || isCycle === 76) continue

    if (get('F') !== undefined) feed = get('F')!
    const g = gs.find(v => v >= 0 && v <= 3)
    if (g !== undefined) mode = g
    else if (get('X') === undefined && get('Z') === undefined) continue
    const nx = get('X') ?? x, nz = get('Z') ?? z
    if (mode === 0) rapid(Math.hypot((nx - x) / 2, nz - z))
    else if (mode === 1) cutAt(Math.hypot((nx - x) / 2, nz - z), Math.max(nx, x))
    else {
      const chord = Math.hypot((nx - x) / 2, nz - z), r = Math.abs(get('R') ?? 0)
      const arc = r > chord / 2 ? 2 * r * Math.asin(Math.min(1, chord / (2 * r))) : chord
      cutAt(arc, Math.max(nx, x))
    }
    x = nx; z = nz
  }
  const changeMin = limits ? changes * limits.toolChangeSec / 60 : 0
  return {
    perTool: [...per.values()].filter(v => v.toolNo > 0).map(v => ({ toolNo: v.toolNo, cutMin: round3(v.cutMin), rapidMin: round3(v.rapidMin) })),
    cutMin: round3(cutMin), rapidMin: round3(rapidMin), changeMin: round3(changeMin), dwellMin: round3(dwellMin),
    totalMin: round3(cutMin + rapidMin + changeMin + dwellMin), changes, unread, estimated,
  }
}

import { readCodeTime } from './codeTime'

/** Cutting minutes of each tool number in a finished program, lathe or mill, read from the text (safe height 50 mm when a mill program does not say). */
export function programToolMinutes(code: string, machineType?: string | null): { toolNo: number; cutMin: number }[] {
  const lathe = /LATHE|TURN/i.test(machineType ?? '') || /\bG9[6-9]\b|\bG7[126]\b/.test(code)
  const t = lathe ? readLatheTime(code) : readCodeTime(code, 50)
  return t.perTool.map(p => ({ toolNo: p.toolNo, cutMin: p.cutMin }))
}
