// Manufacturability (DFM) review of a model: what a process engineer checks before quoting or programming.
// A pure function over the part features and the drawing's dimensions; it reads nothing and changes nothing.
// Rules and limits come from public design guides (see docs/cam.md, "Manufacturability report").
import { IT, SIZE_BOUNDS } from '@/services/drawingNormalize/tolerances'
import type { PartFeatures, Hole } from './features'
import { polygonOf, type P2, type Pocket } from './pockets'

export type DfmSeverity = 'info' | 'warn' | 'risk'
export interface DfmFinding {
  severity: DfmSeverity
  /** Short stable name of the rule, e.g. DEEP_HOLE */
  rule: string
  /** Feature id as the viewer knows it (H0 hole, P1 pocket), or PART */
  where: string
  /** Plain words, for a person who does not program */
  message: string
  suggestion: string
  /** Why this matters (shown on expand) */
  why: string
  source: string
  /** The drawing balloon this comes from, when it does */
  balloon?: string | null
}
export interface DfmDimension {
  balloonNo: string | null; name: string; type: string
  nominal: number | null; upper: number | null; lower: number | null
  fitClass: string | null; ra: number | null
}
export interface DfmSummary {
  setups: number
  directions: string[]
  difficulty: 1 | 2 | 3 | 4 | 5
  specialTools: string[]
  counts: Record<DfmSeverity, number>
}
export interface DfmReport { findings: DfmFinding[]; summary: DfmSummary }

const HUBS = 'Hubs CNC machining design guide (hubs.com/knowledge-base/how-design-parts-cnc-machining)'
const ISO = 'ISO 286-1 tolerance grades (IT)'
const RULE = 'Shop rule of thumb (Machinery\'s Handbook style guidance)'

// ── ISO 286 tolerance grade ───────────────────────────────────────────────────

/** The IT grade (1–16) a tolerance band of this size is, at this nominal size; null above IT16 or above 500 mm. */
export function itGradeOf(nominal: number, band: number): number | null {
  if (!(nominal > 0) || nominal > 500 || !(band >= 0)) return null
  const idx = SIZE_BOUNDS.findIndex(b => nominal <= b)
  const microns = Math.round(band * 1000 * 100) / 100
  for (let g = 1; g <= 16; g++) if (microns <= IT[g][idx] + 1e-9) return g
  return null
}

/** The grade written in a fit such as h6, H7, js5, G7 */
export const gradeOfFit = (fit: string | null): number | null => {
  const m = fit?.trim().match(/^[A-Za-z]{1,2}(\d{1,2})$/)
  const g = m ? Number(m[1]) : NaN
  return g >= 1 && g <= 16 ? g : null
}

/** Standard bright bar diameters (mm) a bar shop usually stocks; check the supplier's list. */
export const BAR_SIZES = [3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 30, 32, 35, 38, 40, 45, 50, 55, 60, 65, 70, 75, 80, 90, 100, 110, 120, 130, 140, 150, 160, 180, 200]
// Tap drill diameters of the common metric coarse threads: [drill, thread]
const TAP_DRILLS: [number, number][] = [[2.5, 3], [3.3, 4], [4.2, 5], [5, 6], [6.8, 8], [8.5, 10], [10.2, 12], [12, 14], [14, 16], [17.5, 20], [21, 24]]

// ── geometry helpers ──────────────────────────────────────────────────────────

const holeDepth = (h: Hole) => Math.abs(h.top - h.bottom)
const depthOf = (p: Pocket) => Math.abs((p.open ? 0 : p.top) - p.floor)

/** Narrowest width of an outline: the smallest extent over every edge direction */
function narrowest(poly: P2[]): number {
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    const l = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (l < 1e-6) continue
    const nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l
    const ds = poly.map(p => p[0] * nx + p[1] * ny)
    best = Math.min(best, Math.max(...ds) - Math.min(...ds))
  }
  return best
}

const segDist = (p: P2, a: P2, b: P2) => {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
}
const ringDist = (a: P2[], b: P2[]) => {
  let d = Infinity
  for (const p of a) for (let i = 0; i < b.length; i++) d = Math.min(d, segDist(p, b[i], b[(i + 1) % b.length]))
  return d
}

type Piece2 = Pocket['loops'][number][number]
/** Direction of travel at the start / end of a piece */
function tangent(s: Piece2, atEnd: boolean): P2 {
  if (!s.arc) { const d: P2 = [s.to[0] - s.from[0], s.to[1] - s.from[1]]; const l = Math.hypot(d[0], d[1]) || 1; return [d[0] / l, d[1] / l] }
  const p = atEnd ? s.to : s.from
  const rx = p[0] - s.arc.c[0], ry = p[1] - s.arc.c[1], l = Math.hypot(rx, ry) || 1
  return s.arc.ccw ? [-ry / l, rx / l] : [ry / l, -rx / l]
}

/** The smallest radius in the pocket's inside corners (0 = a sharp corner), or null when it has none */
function innerCorner(pocket: Pocket): number | null {
  let min: number | null = null
  for (const loop of pocket.loops) {
    loop.forEach((s, i) => {
      // A round piece curving toward the side to be cut is an inside corner of that radius
      if (s.arc?.ccw) min = Math.min(min ?? Infinity, s.arc.r)
      const next = loop[(i + 1) % loop.length]
      const t1 = tangent(s, true), t2 = tangent(next, false)
      const cross = t1[0] * t2[1] - t1[1] * t2[0], dot = t1[0] * t2[0] + t1[1] * t2[1]
      if (cross > 0 && Math.atan2(cross, dot) > 0.17) min = 0
    })
  }
  return min
}

const r1 = (n: number) => Math.round(n * 10) / 10
const r2 = (n: number) => Math.round(n * 100) / 100

// ── the report ────────────────────────────────────────────────────────────────

export function dfmReport(part: PartFeatures, dims: DfmDimension[] = []): DfmReport {
  const out: DfmFinding[] = []
  const tools = new Set<string>()
  const add = (f: DfmFinding) => { out.push(f) }

  // The viewer numbers holes by their place in part.holes (H0, H1 …) and pockets P0, P1 …
  const holes = part.holes
  const holeId = (h: Hole) => `H${holes.indexOf(h)}`

  // 1. Holes
  for (const h of holes) {
    const id = holeId(h), depth = holeDepth(h), ratio = depth / h.dia
    const plain = h.side !== 'R' && h.note === null
    if (plain && ratio > 10) {
      tools.add('Deep-hole (gun) drill')
      add({ severity: ratio >= 25 ? 'risk' : 'warn', rule: 'DEEP_HOLE', where: id,
        message: `Hole Ø${h.dia} is ${r1(depth)} deep, ${r1(ratio)} times its diameter. An ordinary drill cannot do this.`,
        suggestion: 'Allow a gun drill or a deep-hole drill with coolant through the tool, or shorten the hole, or drill from both ends.',
        why: 'A long drill bends and wanders, and chips jam in the flutes. Beyond about 10 times the diameter the hole needs special drilling and costs more.',
        source: HUBS })
    } else if (plain && ratio > 4) {
      add({ severity: 'info', rule: 'LONG_HOLE', where: id,
        message: `Hole Ø${h.dia} is ${r1(depth)} deep, ${r1(ratio)} times its diameter.`,
        suggestion: 'Drill it in steps (peck drilling) so the chips clear. Nothing to change in the design.',
        why: 'Up to 4 times the diameter is easy; up to 10 times is normal but slower with pecking.', source: HUBS })
    }
    if (h.dia < 2.5) {
      tools.add('Small drill (under 2.5 mm)')
      add({ severity: h.dia < 1 ? 'warn' : 'info', rule: 'SMALL_HOLE', where: id,
        message: `Hole Ø${h.dia} is very small.`,
        suggestion: 'Use a larger hole if the design allows (2.5 mm or more is recommended); expect slow, careful drilling.',
        why: 'Small drills break easily and cannot take deep holes.', source: HUBS })
    }
    if (!h.through && h.flat && plain) {
      add({ severity: 'info', rule: 'FLAT_BOTTOM', where: id,
        message: `Hole Ø${h.dia} has a flat bottom.`,
        suggestion: 'A normal drill leaves a cone. Accept a drill-point bottom, or the shop must finish it with an end mill.',
        why: 'A flat bottom needs a second tool and one more operation per hole.', source: HUBS })
    }
    if (!h.through && plain) {
      const remains = part.length - Math.abs(h.bottom)
      if (remains < 1 && remains > -0.01) {
        add({ severity: 'warn', rule: 'THIN_BOTTOM', where: id,
          message: `Hole Ø${h.dia} leaves only ${r2(Math.max(0, remains))} mm of metal below it.`,
          suggestion: 'Make the hole shallower or make it a through hole.',
          why: 'A very thin bottom can bulge or break through when drilled.', source: HUBS })
      }
    }
    if (h.side === 'R' || (h.note !== null && /another set-up|Angled/.test(h.note))) {
      tools.add('Rotary table / indexer or angle head')
      add({ severity: 'warn', rule: 'ANGLED_HOLE', where: id,
        message: `Hole Ø${h.dia} is ${h.side === 'R' ? 'drilled from the side' : 'at an angle or hidden'}: it cannot be drilled in the main set-up.`,
        suggestion: 'Plan an extra set-up, a rotary table or live tooling, or change the hole direction to the main one.',
        why: 'Each new direction means unclamping, re-fixing and re-finding the zero, which adds time and error.', source: HUBS })
    }
    // A diameter that is a tap drill is probably a thread
    const tap = TAP_DRILLS.find(([drill]) => Math.abs(drill - h.dia) < 0.06)
    if (tap && h.side !== 'R') {
      const nominal = tap[1], usable = h.through ? depth : depth - nominal
      if (usable < nominal) {
        add({ severity: 'warn', rule: 'THREAD_SHORT', where: id,
          message: `If this Ø${h.dia} hole is an M${nominal} thread, only about ${r1(Math.max(0, usable))} mm of thread fits (less than 1 x diameter).`,
          suggestion: `Make the hole deeper: a thread length of 1.5 x M${nominal} = ${r1(1.5 * nominal)} mm is usually enough, plus about ${nominal} mm of drilled depth below it.`,
          why: 'A thread shorter than one diameter does not hold; the screw strips out.', source: HUBS })
      } else if (usable > 3 * nominal) {
        add({ severity: 'info', rule: 'THREAD_LONG', where: id,
          message: `If this Ø${h.dia} hole is an M${nominal} thread, ${r1(usable)} mm of thread is more than 3 x diameter.`,
          suggestion: 'Thread only 1.5 x diameter (up to 3 x for soft metal); the rest can stay as a plain drilled hole.',
          why: 'The first threads carry nearly all the load; a long tapped hole only raises the risk of a broken tap.', source: HUBS })
      }
    }
  }

  // Spacing between holes of one side, and to the part's edge when it is not turned
  const upright = holes.filter(h => h.side !== 'R' && h.note === null)
  for (let i = 0; i < upright.length; i++) {
    for (let j = i + 1; j < upright.length; j++) {
      const a = upright[i], b = upright[j]
      if (a.side !== b.side) continue
      const gap = Math.hypot(a.x - b.x, a.y - b.y) - (a.dia + b.dia) / 2
      if (gap > 0.02 && gap < 0.8) {
        add({ severity: gap < 0.5 ? 'risk' : 'warn', rule: 'THIN_WEB', where: holeId(a),
          message: `Holes Ø${a.dia} and Ø${b.dia} leave a wall of only ${r2(gap)} mm between them.`,
          suggestion: 'Move them apart so the wall is 0.8 mm or more (better 1 x the hole diameter, especially for threads).',
          why: 'A thin wall bends under the drill and can crack when a thread is cut.', source: HUBS })
      }
    }
  }
  if (!part.turned) {
    for (const h of upright) {
      const ys = h.side === 'B' ? [-part.extent.y[1], -part.extent.y[0]] : part.extent.y
      const edge = Math.min(h.x - h.dia / 2 - part.extent.x[0], part.extent.x[1] - h.x - h.dia / 2, h.y - h.dia / 2 - ys[0], ys[1] - h.y - h.dia / 2)
      if (edge < 0.8 && edge > -0.5) {
        add({ severity: edge < 0.5 ? 'risk' : 'warn', rule: 'EDGE_DISTANCE', where: holeId(h),
          message: `Hole Ø${h.dia} is only ${r2(Math.max(0, edge))} mm from the edge of the part.`,
          suggestion: 'Keep at least 1 x the diameter (1.5 x for a tapped hole) between the hole and the edge.',
          why: 'The thin wall left beside the hole breaks out or bulges.', source: HUBS })
      }
    }
  }

  // 2. Pockets
  const rings = part.pockets.map(p => polygonOf(p.loops[0]))
  const wallFinding = (where: string, wall: number, height: number, who: string) => {
    if (wall > 0.02 && wall < 0.8) {
      add({ severity: wall < 0.5 ? 'risk' : 'warn', rule: 'THIN_WALL', where,
        message: `${who} leave a wall only ${r2(wall)} mm thick.`,
        suggestion: 'Make walls at least 0.8 mm (metal); 0.5 mm is the feasible limit.',
        why: 'Thin walls bend away from the cutter, vibrate and can break; they cost extra light passes and checks.', source: HUBS })
    } else if (wall >= 0.8 && height / wall > 15) {
      tools.add('Light finishing cuts (tall thin wall)')
      add({ severity: 'warn', rule: 'TALL_THIN_WALL', where,
        message: `${who} leave a wall ${r1(wall)} mm thick and ${r1(height)} mm tall (${r1(height / wall)} : 1).`,
        suggestion: 'Make it thicker, or lower, or add a rib. Tall thin walls vibrate and spring away from the cutter.',
        why: 'A wall this slender chatters, leaves a bad surface and ends up thinner at the top than at the bottom.', source: RULE })
    }
  }
  part.pockets.forEach((p, i) => {
    const id = `P${i}`, depth = depthOf(p), width = narrowest(rings[i])
    const corner = innerCorner(p)
    if (Number.isFinite(width) && width > 0 && depth / width > 4 && !p.open) {
      tools.add('Long-reach end mill')
      add({ severity: depth / width > 10 ? 'risk' : 'warn', rule: 'DEEP_POCKET', where: id,
        message: `Pocket ${i + 1} is ${r1(depth)} deep but only ${r1(width)} wide (${r1(depth / width)} : 1).`,
        suggestion: 'Make it wider or shallower. About 4 : 1 is the usual limit; up to 10 : 1 needs special long tools.',
        why: 'The cutter must be narrower than the pocket and long enough to reach the floor; a long thin cutter bends and chatters.', source: HUBS })
    }
    if (corner === 0) {
      tools.add('Small end mill or EDM for sharp corners')
      add({ severity: 'warn', rule: 'SHARP_CORNER', where: id,
        message: `Pocket ${i + 1} has sharp inside corners. A round cutter cannot cut them square.`,
        suggestion: `Put a radius in every inside corner, at least 1/3 of the depth (here ${r1(depth / 3)} mm). A square corner needs a relief cut or EDM.`,
        why: 'A milling cutter is round, so it always leaves a radius at least as big as itself.', source: HUBS })
    } else if (corner !== null) {
      const toolDia = 2 * corner, reach = depth / toolDia
      if (reach > 4) {
        tools.add(`End mill under Ø${r1(toolDia)} with long reach`)
        add({ severity: reach > 10 ? 'risk' : 'warn', rule: 'SLENDER_CUTTER', where: id,
          message: `Pocket ${i + 1} has R${r1(corner)} corners at ${r1(depth)} depth: the cutter that fits is Ø${r1(toolDia)} or smaller and ${r1(reach)} times as long as it is wide.`,
          suggestion: `Use a corner radius of ${r1(depth / 3)} mm or more (1/3 of the depth) so a stronger cutter can be used.`,
          why: 'A cutter longer than about 4 times its diameter bends; the walls get tapered and rough, and cutting becomes slow.', source: HUBS })
      } else if (corner < depth / 3 - 0.01) {
        add({ severity: 'info', rule: 'CORNER_RADIUS', where: id,
          message: `Pocket ${i + 1} corner radius R${r1(corner)} is smaller than 1/3 of its depth (${r1(depth / 3)} mm).`,
          suggestion: `A radius of ${r1(depth / 3)} mm or more lets the shop use a stiff cutter and cut faster.`,
          why: 'Bigger corner radii allow bigger, stiffer cutters.', source: HUBS })
      }
    }
    if (!p.through) {
      const floorLeft = part.length - Math.abs(p.floor)
      if (floorLeft < 1 && floorLeft >= 0) {
        add({ severity: 'warn', rule: 'THIN_FLOOR', where: id,
          message: `Pocket ${i + 1} leaves only ${r2(floorLeft)} mm of floor.`,
          suggestion: 'Leave at least 0.8 mm (better 1.5 mm).',
          why: 'A very thin floor flexes under the cutter and may break through.', source: HUBS })
      }
    }
  })
  for (let i = 0; i < part.pockets.length; i++) {
    for (let j = i + 1; j < part.pockets.length; j++) {
      if (part.pockets[i].side !== part.pockets[j].side) continue
      const wall = Math.min(ringDist(rings[i], rings[j]), ringDist(rings[j], rings[i]))
      wallFinding(`P${i}`, wall, Math.min(depthOf(part.pockets[i]), depthOf(part.pockets[j])), `Pockets ${i + 1} and ${j + 1}`)
    }
    const p = part.pockets[i]
    if (!part.turned && !p.open) {
      const ys = p.side === 'B' ? [-part.extent.y[1], -part.extent.y[0]] : part.extent.y
      const xs = part.extent.x
      const wall = Math.min(...rings[i].flatMap(([x, y]) => [x - xs[0], xs[1] - x, y - ys[0], ys[1] - y]))
      wallFinding(`P${i}`, wall, depthOf(p), `Pocket ${i + 1} and the outside edge`)
    }
  }

  // 3. Turned parts
  const dia = part.maxDia
  if (part.turned && dia > 0) {
    const ld = part.length / dia
    if (ld > 8) {
      tools.add('Steady rest')
      add({ severity: 'risk', rule: 'SLENDER_SHAFT', where: 'PART',
        message: `The part is ${r1(ld)} times as long as it is wide (L/D). It will bend away from the tool.`,
        suggestion: 'Plan a steady rest (and a tailstock), cut in small passes, or make the part from thicker stock and reduce the length.',
        why: 'A long thin shaft deflects under the cut, giving a taper, chatter and sizes out of tolerance.', source: RULE })
    } else if (ld > 4) {
      tools.add('Tailstock / live centre')
      add({ severity: 'warn', rule: 'LONG_PART', where: 'PART',
        message: `The part is ${r1(ld)} times as long as it is wide (L/D).`,
        suggestion: 'Support the free end with a tailstock centre.',
        why: 'Above about 3 to 4 times the diameter the unsupported end springs away from the cut.', source: RULE })
    }
    const stock = BAR_SIZES.find(s => s >= dia + 1)
    if (!stock) {
      add({ severity: 'info', rule: 'BAR_STOCK', where: 'PART',
        message: `Ø${r1(dia)} is above the usual bar sizes.`,
        suggestion: 'Buy forging, casting or cut round slices from large bar; confirm with the supplier.',
        why: 'Bright bar is stocked only up to a certain size.', source: RULE })
    } else {
      const waste = 1 - (dia / stock) ** 2
      if (waste > 0.4) {
        add({ severity: 'info', rule: 'BAR_STOCK', where: 'PART',
          message: `Ø${r1(dia)} needs Ø${stock} bar: about ${Math.round(waste * 100)} % of the outer material becomes chips.`,
          suggestion: 'If the design allows, change the largest diameter to just under a standard bar size.',
          why: 'Standard bar sizes jump in steps; the gap is paid for as scrap.', source: RULE })
      }
    }
    const groove = (pieces: PartFeatures['outer'], bore: boolean) => pieces.forEach((p, i) => {
      const prev = pieces[i - 1], next = pieces[i + 1]
      if (!prev || !next || p.seg.arc || Math.abs(p.seg.r1 - p.seg.r2) > 0.01) return
      const r = p.seg.r1
      const beyond = (o: typeof p) => bore ? Math.max(o.seg.r1, o.seg.r2) < r - 0.2 : Math.min(o.seg.r1, o.seg.r2) > r + 0.2
      if (!beyond(prev) || !beyond(next)) return
      const width = p.z2 - p.z1
      const depth = bore ? r - Math.max(prev.seg.r2, next.seg.r1) : Math.min(prev.seg.r2, next.seg.r1) - r
      if (bore) tools.add('Internal grooving tool')
      if (bore || depth / width > 2 || width < 1.5) {
        if (!bore) tools.add('Narrow grooving insert')
        add({ severity: depth / width > 4 || width < 1 ? 'warn' : 'info', rule: bore ? 'INTERNAL_GROOVE' : 'NARROW_GROOVE', where: 'PART',
          message: `${bore ? 'Internal groove' : 'Groove'} ${r1(width)} wide and ${r1(Math.abs(depth))} deep at ${r1(p.z1 - part.zMax)} to ${r1(p.z2 - part.zMax)} from end A.`,
          suggestion: bore ? 'Needs a small internal grooving tool; widen it or check the tool fits the bore.' : 'Widen the groove or reduce the depth so a standard grooving insert can be used (depth under about 2 x width).',
          why: 'A narrow deep groove needs a thin, weak insert that breaks easily, and chips are hard to clear.', source: RULE })
      }
    })
    groove(part.outer, false)
    groove(part.inner, true)

    if (part.inner.length) {
      const small = part.inner.reduce((a, b) => (a.seg.r1 + a.seg.r2 <= b.seg.r1 + b.seg.r2 ? a : b))
      const d = small.seg.r1 + small.seg.r2
      const reach = Math.min(small.z2 - part.zMin, part.zMax - small.z1)
      const ratio = reach / d
      if (ratio > 4 && d > 0) {
        tools.add('Boring bar with long reach')
        add({ severity: ratio > 8 ? 'risk' : 'warn', rule: 'LONG_BORE', where: 'PART',
          message: `The Ø${r1(d)} bore is about ${r1(reach)} deep (${r1(ratio)} times its diameter).`,
          suggestion: 'Bore from both ends, use a carbide or anti-vibration boring bar, or widen the bore.',
          why: 'A boring bar must be thinner than the bore; the longer it is, the more it bends and the rougher the bore surface.', source: RULE })
      }
    }
    let thin = Infinity
    const lerp = (s: PartFeatures['outer'][number], z: number) => s.seg.r1 + (s.seg.r2 - s.seg.r1) * ((z - s.z1) / (s.z2 - s.z1 || 1))
    for (const o of part.outer) {
      for (const b of part.inner) {
        const z1 = Math.max(o.z1, b.z1), z2 = Math.min(o.z2, b.z2)
        if (z2 - z1 < 0.01) continue
        for (const z of [z1, (z1 + z2) / 2, z2]) thin = Math.min(thin, lerp(o, z) - lerp(b, z))
      }
    }
    if (thin < 1.5 && thin > 0) {
      add({ severity: thin < 0.5 ? 'risk' : thin < 0.8 ? 'warn' : 'info', rule: 'THIN_TUBE', where: 'PART',
        message: `The turned wall is only ${r2(thin)} mm thick at its thinnest.`,
        suggestion: 'Make it at least 0.8 mm; for a wall under about 1.5 mm use soft jaws or a mandrel so the chuck does not squeeze it out of round.',
        why: 'A thin ring springs under the chuck and the cutter and ends up oval when released.', source: HUBS })
    }
  }

  // 4. Drawing: tolerance grades and surface finish
  for (const d of dims) {
    if (d.type === 'ANGLE' || d.type === 'GDT' || d.type === 'THREAD' || d.type === 'CHAMFER' || d.nominal === null) continue
    const nominal = d.nominal
    const label = `${d.name}${d.balloonNo ? ` (balloon ${d.balloonNo})` : ''}`
    const near = d.type === 'DIAMETER' ? holes.find(h => Math.abs(h.dia - nominal) <= 0.05) : undefined
    const where = near ? holeId(near) : 'PART'
    const band = d.upper !== null && d.lower !== null ? Math.abs(d.upper - d.lower) : null
    const grade = gradeOfFit(d.fitClass) ?? (band !== null ? itGradeOf(nominal, band) : null)
    if (grade !== null && grade <= 6) {
      tools.add(grade <= 5 ? 'Grinding / honing' : 'Finish allowance for grinding or fine boring')
      add({ severity: grade <= 5 ? 'risk' : 'warn', rule: 'TIGHT_TOLERANCE', where, balloon: d.balloonNo,
        message: `${label}: size ${nominal} has a tolerance of IT${grade}. Normal turning and milling reach about IT8 to IT7.`,
        suggestion: grade <= 5
          ? 'Leave grinding or honing allowance (0.2 to 0.3 mm) on this size and plan a measuring step with a gauge.'
          : 'Leave 0.1 to 0.2 mm for a finishing pass or grinding, plan the exact measuring tool, and check that the tolerance is really needed.',
        why: 'Tighter than IT7 costs much more: slow finishing, temperature control, special tools and 100 % measuring.', source: ISO })
    } else if (grade === 7) {
      add({ severity: 'info', rule: 'TOLERANCE_IT7', where, balloon: d.balloonNo,
        message: `${label}: size ${nominal} has a tolerance of IT7.`,
        suggestion: 'Reachable with a good finishing pass, reaming or fine boring. Check by measuring, not by feel.',
        why: 'IT7 is at the limit of normal finishing; tool wear shows quickly.', source: ISO })
    }
    if (d.ra !== null && d.ra <= 0.8) {
      tools.add('Grinding / fine finishing')
      add({ severity: d.ra <= 0.4 ? 'risk' : 'warn', rule: 'SURFACE_FINISH', where, balloon: d.balloonNo,
        message: `${label}: surface finish Ra ${d.ra} µm.`,
        suggestion: d.ra <= 0.4
          ? 'Needs grinding, honing or lapping. Plan this as a separate step.'
          : 'Needs a light finishing pass with a sharp, well-set insert or a wiper insert; Ra 0.8 is near the limit of turning.',
        why: 'The ordinary machined surface is Ra 3.2 to 1.6; each finer step adds time or another process.', source: HUBS })
    }
  }

  // 5. Set-ups and work holding
  const directions = new Set<string>(['A'])
  for (const h of holes) if (h.side === 'B') directions.add('B')
  for (const p of part.pockets) if (p.side === 'B') directions.add('B')
  for (const h of holes) if (h.side === 'R' || (h.note !== null && /Angled/.test(h.note))) directions.add(`R${h.angle ?? ''}`)
  const setups = directions.size
  if (setups >= 4) {
    add({ severity: setups >= 6 ? 'risk' : 'warn', rule: 'MANY_SETUPS', where: 'PART',
      message: `The features need ${setups} directions (${[...directions].join(', ')}): ${setups} separate set-ups.`,
      suggestion: 'Try to bring features to one or two sides, or plan a 4th axis / 5-axis machine or a fixture.',
      why: 'Each set-up costs clamping time and adds position error between features. Up to 3 is reasonable.', source: HUBS })
  }
  if (!part.turned) {
    if (part.length < 8) {
      add({ severity: 'info', rule: 'WORKHOLDING', where: 'PART',
        message: `The part is only ${r1(part.length)} mm thick.`,
        suggestion: 'A vice needs about 3 to 5 mm of grip; use a vacuum table, soft jaws, or leave an outer frame that is cut off last.',
        why: 'A thin part has no room to grip and lifts or vibrates.', source: RULE })
    } else {
      add({ severity: 'info', rule: 'WORKHOLDING', where: 'PART',
        message: `Hold it in a vice on the sides: ${setups === 1 ? 'one set-up from end A' : `${setups} set-ups`}.`,
        suggestion: 'Machine the two big flat faces first so they serve as the datum; leave 5 mm or more of grip below the deepest pocket.',
        why: 'Every feature is measured from the datum faces; a rough datum spreads errors to all of them.', source: RULE })
    }
  } else if (part.outer.length) {
    const ends = [part.outer[0], part.outer[part.outer.length - 1]]
    const grip = Math.max(...ends.map(p => 2 * Math.max(p.seg.r1, p.seg.r2)))
    add({ severity: 'info', rule: 'WORKHOLDING', where: 'PART',
      message: `Grip it in a chuck on the Ø${r1(grip)} end (or the bar) and leave 10 mm or more inside the jaws.`,
      suggestion: 'Machine one end, flip it into soft jaws for the second end; keep a datum face or shoulder for the flip.',
      why: 'The chuck needs enough length of the part to hold it against the cutting force.', source: RULE })
  }

  // Difficulty 1-5: risks and warnings, extra set-ups and special tools raise it
  const count = (s: DfmSeverity) => out.filter(f => f.severity === s).length
  const score = 1 + 0.9 * count('risk') + 0.35 * count('warn') + 0.5 * (setups - 1) + 0.25 * tools.size
  const difficulty = Math.max(1, Math.min(5, Math.round(score))) as DfmSummary['difficulty']
  const order = { risk: 0, warn: 1, info: 2 } as const
  out.sort((a, b) => order[a.severity] - order[b.severity])
  return {
    findings: out,
    summary: { setups, directions: [...directions], difficulty, specialTools: [...tools], counts: { info: count('info'), warn: count('warn'), risk: count('risk') } },
  }
}

/** A roughness written on a drawing ("Ra 0.8", "1,6") */
export const parseRa = (text: string | null | undefined): number | null => {
  const m = text?.replace(',', '.').match(/\d+(\.\d+)?/)
  return m ? Number(m[0]) : null
}
