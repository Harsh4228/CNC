// Turned profile → Fanuc lathe programs, one per clamping (end A, then end B), with the control's own cycles:
// G72 facing, G71 roughing, G70 finishing. Setup coordinates: Z0 = finished face, Z negative into the part.
import { type PartFeatures, type Piece, rAt, round3 } from './features'

export interface LatheSettings {
  /** null = largest diameter + 2 × stock */
  stockDia: number | null
  /** Material to remove per side, on diameters and on faces */
  stockPerSide: number
  /** Diameter the bore starts from (cored or drilled); null = smallest bore − 2 × stock */
  preHoleDia: number | null
  depthOfCut: number
  retract: number
  finishX: number
  finishZ: number
  roughFeed: number
  finishFeed: number
  cuttingSpeed: number
  maxRpm: number
  /** Spindle speed limit word: G50 (most Fanuc lathes) or G92 (G-code system B / C) */
  maxSpeedCode: 'G50' | 'G92'
  home: 'G28' | 'G30'
  noseComp: boolean
  programNo: number
  tools: { roughOd: string; finishOd: string; roughBore: string; finishBore: string }
}

interface Span { near: number; far: number; at: (z: number) => number; arc?: { zc: number; rc: number; R: number } }
interface Move { z: number; r: number; arc?: { cw: boolean; R: number } }
interface Path { start: Move; moves: Move[]; dips: { from: number; to: number; dia: number }[] }
type Sign = 1 | -1

export interface Setup {
  end: 'A' | 'B'
  code: string
  minutes: number
  stockR: number
  faceStock: number
  preHoleR: number
  /** Half section of the finished part: [z, r] outline */
  model: [number, number][]
  /** Roughing passes: z1, r1, z2, r2 */
  rough: [number, number, number, number][]
  finishOd: [number, number][]
  finishBore: [number, number][]
  notes: string[]
  /** Largest difference between the program's profile (read back from the code) and the model, mm */
  deviation: number
}

/** Exact diameters to aim at (middle of the drawing tolerance), by the model's diameter */
export interface Targets { outer: Map<number, number>; inner: Map<number, number> }
export const diaKey = (dia: number) => Math.round(dia * 1000)

const EPS = 0.002
const num = (n: number) => {
  const s = (Math.round(n * 1000) / 1000).toFixed(3).replace(/0+$/, '')
  return s === '-0.' ? '0.' : s
}

function spansOf(pieces: Piece[], part: PartFeatures, end: 'A' | 'B', target: Map<number, number>): Span[] {
  const toZ = (z: number) => end === 'A' ? z - part.zMax : part.zMin - z
  const back = (z: number) => end === 'A' ? z + part.zMax : part.zMin - z
  const aim = (r: number) => { const d = target.get(diaKey(2 * r)); return d === undefined ? r : d / 2 }
  return pieces.flatMap(({ z1, z2, seg }): Span[] => {
    const [near, far] = end === 'A' ? [toZ(z2), toZ(z1)] : [toZ(z1), toZ(z2)]
    if (seg.arc) {
      const arc = { zc: toZ(seg.arc.zc), rc: seg.arc.rc, R: seg.arc.R }
      const at = (z: number) => rAt(seg, back(z))
      // Split at the top / bottom of the arc, so every piece only rises or only falls
      return arc.zc < near - EPS && arc.zc > far + EPS
        ? [{ near, far: arc.zc, at, arc }, { near: arc.zc, far, at, arc }]
        : [{ near, far, at, arc }]
    }
    const rNear = aim(rAt(seg, back(near))), rFar = aim(rAt(seg, back(far)))
    return [{ near, far, at: (z: number) => near === far ? rFar : rNear + (rFar - rNear) * (near - z) / (near - far) }]
  }).sort((a, b) => b.near - a.near)
}

/**
 * The first flat land at the extreme radius, going in from the face. Chamfers and radii that lead up to it are not
 * part of the land: each is cut from its own end.
 */
function extremeRun(spans: Span[], sign: Sign) {
  const values = (s: Span) => [s.near, (s.near + s.far) / 2, s.far].map(z => sign * s.at(z))
  const best = Math.max(...spans.flatMap(values))
  const flat = (s: Span) => Math.min(...values(s)) >= best - EPS
  const first = spans.findIndex(flat)
  if (first < 0) {
    // No land: the extreme is one edge, where two pieces meet
    const s = spans.find(x => Math.max(...values(x)) >= best - EPS)!
    const z = sign * s.at(s.near) >= best - EPS ? s.near : s.far
    return { near: z, far: z, r: sign * best }
  }
  let last = first
  while (spans[last + 1] && flat(spans[last + 1]) && spans[last].far - spans[last + 1].near < 0.01) last++
  return { near: spans[first].near, far: spans[last].far, r: sign * best }
}

/**
 * The tool path along the profile, from the face to `limit`. A roughing cycle only goes one way (outside: the
 * diameter never gets smaller; bore: never larger), so grooves and recesses are held level and reported.
 */
function pathOf(spans: Span[], limit: number, sign: Sign): Path | null {
  const inRange = spans.filter(s => s.near > limit + EPS)
  if (!inRange.length) return null
  const start: Move = { z: inRange[0].near, r: inRange[0].at(inRange[0].near) }
  const moves: Move[] = []
  const dips: Path['dips'] = []
  let cur = start
  const go = (m: Move) => {
    if (Math.abs(m.z - cur.z) < EPS && Math.abs(m.r - cur.r) < EPS) return
    const last = moves.at(-1), before = moves.at(-2) ?? start
    // Two level (or two vertical) straight moves in a row become one
    if (!m.arc && last && !last.arc && ((Math.abs(m.r - last.r) < EPS && Math.abs(last.r - before.r) < EPS) || (Math.abs(m.z - last.z) < EPS && Math.abs(last.z - before.z) < EPS))) moves[moves.length - 1] = m
    else moves.push(m)
    cur = m
  }
  for (const s of inRange) {
    const far = Math.max(s.far, limit)
    const a = s.at(s.near), b = s.at(far)
    if (sign * a >= sign * cur.r - EPS && sign * b >= sign * a - EPS) {
      if (Math.abs(a - cur.r) > EPS) go({ z: s.near, r: a })
      if (s.arc) {
        const { zc, rc, R } = s.arc
        const turn = (s.near - zc) * (b - rc) - (a - rc) * (far - zc)
        go({ z: far, r: b, arc: { cw: turn < 0, R } })
      } else go({ z: far, r: b })
      continue
    }
    // The wrong way (a groove, a recess, an undercut): stay level, then carry on where the profile comes back
    dips.push({ from: s.near, to: far, dia: round3(2 * (sign > 0 ? Math.min(a, b) : Math.max(a, b))) })
    if (sign * b > sign * cur.r + EPS && sign * a <= sign * cur.r) {
      // Comes back past the level: find where, stay level up to there, then follow it
      let lo = far, hi = s.near
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2
        if (sign * s.at(mid) > sign * cur.r) lo = mid
        else hi = mid
      }
      const level = cur.r
      go({ z: hi, r: level })
      go({ z: far, r: b, ...(s.arc && { arc: { cw: (hi - s.arc.zc) * (b - s.arc.rc) - (level - s.arc.rc) * (far - s.arc.zc) < 0, R: s.arc.R } }) })
    } else if (sign * a > sign * cur.r + EPS) {
      go({ z: s.near, r: a })
      go({ z: far, r: a })
    } else go({ z: far, r: cur.r })
  }
  return { start, moves, dips }
}

/** Points of one move, arcs cut into short straight pieces */
function points(from: Move, to: Move): [number, number][] {
  if (!to.arc) return [[to.z, to.r]]
  const dz = to.z - from.z, dr = to.r - from.r, chord = Math.hypot(dz, dr)
  if (!chord) return [[to.z, to.r]]
  const h = Math.sqrt(Math.max(0, to.arc.R ** 2 - (chord / 2) ** 2)) * (to.arc.cw ? -1 : 1)
  const zc = (from.z + to.z) / 2 - dr / chord * h, rc = (from.r + to.r) / 2 + dz / chord * h
  const a0 = Math.atan2(from.r - rc, from.z - zc)
  let sweep = Math.atan2(to.r - rc, to.z - zc) - a0
  if (to.arc.cw) while (sweep > 0) sweep -= 2 * Math.PI
  else while (sweep < 0) sweep += 2 * Math.PI
  return Array.from({ length: 48 }, (_, i) => {
    const a = a0 + sweep * (i + 1) / 48
    return [zc + to.arc!.R * Math.cos(a), rc + to.arc!.R * Math.sin(a)] as [number, number]
  })
}

function sample(path: Path): [number, number][] {
  let from = path.start
  const out: [number, number][] = [[from.z, from.r]]
  for (const m of path.moves) { out.push(...points(from, m)); from = m }
  return out
}

/** The first position going into the part where the profile reaches the level (else the end of the path) */
function reach(line: [number, number][], level: number, sign: Sign) {
  for (let i = 0; i < line.length; i++) {
    if (sign * line[i][1] < sign * level) continue
    if (!i) return line[0][0]
    const [z0, r0] = line[i - 1], [z1, r1] = line[i]
    return r1 === r0 ? z1 : z0 + (z1 - z0) * (level - r0) / (r1 - r0)
  }
  return line.at(-1)![0]
}

/** Profile blocks of a G71 cycle, numbered N(p) … N(q) */
function cycleBlocks(path: Path, p: number, q: number, endX: number): string[] {
  const out = [`N${p} G00 X${num(2 * path.start.r)}`, `G01 Z${num(path.start.z)}`]
  let { z, r } = path.start
  for (const m of path.moves) {
    const words = [
      ...(Math.abs(m.r - r) > EPS / 2 || m.arc ? [`X${num(2 * m.r)}`] : []),
      ...(Math.abs(m.z - z) > EPS / 2 || m.arc ? [`Z${num(m.z)}`] : []),
    ]
    if (words.length) out.push(`${m.arc ? (m.arc.cw ? 'G02' : 'G03') : 'G01'} ${words.join(' ')}${m.arc ? ` R${num(m.arc.R)}` : ''}`)
    z = m.z; r = m.r
  }
  out.push(`N${q} G01 X${num(endX)}`)
  return out
}

/**
 * Independent check: read the profile blocks back from the program (as the control would) and compare them with the
 * model's outline at many positions.
 */
function deviationOf(blocks: string[], spans: Span[], limit: number, sign: Sign): number {
  let from: Move = { z: 0, r: 0 }
  const line: [number, number][] = []
  for (const [i, block] of blocks.slice(0, -1).entries()) {
    const word = (l: string) => { const m = new RegExp(`(?:^| )${l}(-?[\\d.]+)`).exec(block); return m ? Number(m[1]) : undefined }
    const x = word('X'), z = word('Z'), R = word('R')
    const to: Move = { z: z ?? from.z, r: x === undefined ? from.r : x / 2, ...(R !== undefined && { arc: { cw: block.includes('G02 '), R } }) }
    if (i === 0) { from = { ...to, z: spans[0].near }; line.push([from.z, from.r]); continue }
    line.push(...points(from, to))
    from = to
  }
  const inRange = spans.filter(s => s.near > limit + EPS)
  const away = (z: number, r: number) => Math.min(...line.slice(1).map(([z1, r1], i) => {
    const [z0, r0] = line[i]
    const l = (z1 - z0) ** 2 + (r1 - r0) ** 2
    const t = l ? Math.min(1, Math.max(0, ((z - z0) * (z1 - z0) + (r - r0) * (r1 - r0)) / l)) : 0
    return Math.hypot(z - z0 - t * (z1 - z0), r - r0 - t * (r1 - r0))
  }))
  let worst = 0
  for (const s of inRange) {
    const far = Math.max(s.far, limit)
    for (let k = 1; k < 8; k++) {
      const z = s.near + (far - s.near) * k / 8
      // What one-way cutting can leave at z: the extreme of everything between the face and z
      let want = sign * s.at(z)
      for (const o of inRange) {
        if (o.near <= z) continue
        for (let j = 0; j <= 8; j++) { const at = o.near + (Math.max(o.far, z) - o.near) * j / 8; want = Math.max(want, sign * o.at(at)) }
      }
      if (line.length > 1) worst = Math.max(worst, away(z, sign * want))
    }
  }
  return round3(worst)
}

export function lathePrograms(part: PartFeatures, settings: LatheSettings, targets: Targets, name: string): Setup[] {
  const s = settings
  const stockR = (s.stockDia ?? part.maxDia + 2 * s.stockPerSide) / 2
  if (stockR < part.maxDia / 2 - EPS) throw new Error(`The stock Ø${round3(2 * stockR)} is smaller than the part Ø${round3(part.maxDia)}`)
  const clean = name.replace(/[^A-Za-z0-9 ._-]/g, ' ').slice(0, 40).toUpperCase()

  // A bore that runs through the whole part, and its smallest radius
  const through = part.inner.length > 0 && part.inner[0].z1 - part.zMin < 0.05 && part.zMax - part.inner.at(-1)!.z2 < 0.05
    && part.inner.every((p, i) => !i || p.z1 - part.inner[i - 1].z2 < 0.05)
  const throughR = through ? Math.min(...part.inner.flatMap(p => [rAt(p.seg, p.z1), rAt(p.seg, p.z2)])) : 0
  let boredLand = 0

  return (['A', 'B'] as const).map((end, index) => {
    const notes: string[] = []
    const outer = spansOf(part.outer, part, end, targets.outer)
    const inner = spansOf(part.inner, part, end, targets.inner)

    // Outside: end A goes over the largest diameter, end B stops where it starts
    const big = extremeRun(outer, 1)
    const odLimit = end === 'A' ? big.far : big.near
    const od = pathOf(outer, odLimit, 1)

    // Bore: the run that is open at this face, down to the smallest diameter (end A goes through it)
    let open = 0
    if (inner.length && inner[0].near > -0.05) {
      open = 1
      while (inner[open] && inner[open - 1].far - inner[open].near < 0.01) open++
    }
    const bore = inner.slice(0, open)
    const small = bore.length ? extremeRun(bore, -1) : null
    const boreLimit = small ? (end === 'A' ? small.far : small.near) : 0
    let idPath = small ? pathOf(bore, boreLimit, -1) : null

    let preHoleR = 0
    if (idPath) {
      const smallest = Math.min(idPath.start.r, ...idPath.moves.map(m => m.r))
      // Already bored from end A: this end only takes the chamfer / counterbore
      const done = index === 1 && boredLand > 0 && Math.abs(boredLand - (small?.r ?? 0)) < 0.01
      preHoleR = done ? boredLand - 1 : s.preHoleDia != null ? s.preHoleDia / 2 : smallest - s.stockPerSide
      if (preHoleR >= smallest - EPS) throw new Error(`The pre-hole Ø${round3(2 * preHoleR)} must be smaller than the bore Ø${round3(2 * smallest)}`)
      if (preHoleR < 4) {
        notes.push(`Bore Ø${round3(2 * smallest)} is too small to rough bore from a hole: drill / ream it. No boring code is made for this end.`)
        idPath = null
        preHoleR = 0
      } else if (!done) {
        notes.push(`The boring starts from a Ø${round3(2 * preHoleR)} hole: core or drill it first.`)
        const goesOn = inner.some(x => x.near <= boreLimit + 0.01 && x.far < boreLimit - 0.01)
        if (!goesOn && -boreLimit < part.length - 0.05) notes.push(`Blind bore: drill the pre-hole to Z${round3(boreLimit)}. The bottom inside the pre-hole is not faced.`)
      }
      if (idPath && index === 0) boredLand = small!.r
    }

    for (const d of od?.dips ?? []) notes.push(`Outside groove / recess to Ø${d.dia} between Z${round3(d.from)} and Z${round3(d.to)} is NOT cut. Add it with a grooving tool.`)
    for (const d of idPath?.dips ?? []) notes.push(`Bore groove / undercut to Ø${d.dia} between Z${round3(d.from)} and Z${round3(d.to)} is NOT cut. Add it with a grooving bar.`)
    const length = part.length

    const stockD = 2 * stockR
    const faceStock = s.stockPerSide
    const faceEndX = idPath ? Math.max(-1.6, 2 * preHoleR - 2) : through ? Math.max(-1.6, 2 * throughR - 2) : -1.6
    const home = `${s.home} U0. W0.`
    const rough: Setup['rough'] = []
    let minutes = 0
    const rpm = (dia: number) => Math.min(s.maxRpm, 1000 * s.cuttingSpeed / (Math.PI * Math.max(Math.abs(dia), 1)))
    const cutTime = (length: number, dia: number, feed: number) => { minutes += length / (feed * rpm(dia)) }
    const pass = (z1: number, r1: number, z2: number, r2: number) => {
      rough.push([round3(z1), round3(r1), round3(z2), round3(r2)])
      const length = Math.hypot(z2 - z1, r2 - r1)
      cutTime(length, r1 + r2, s.roughFeed)
      minutes += length / 8000   // back at rapid
    }

    const code: string[] = [
      '%',
      `O${String(s.programNo + index).padStart(4, '0')} (${clean} - END ${end})`,
      `(STOCK DIA ${num(stockD)} - LENGTH ${num(length + 2 * faceStock)})`,
      `(Z0 = FINISHED FACE ON END ${end})`,
    ]
    const tool = (title: string, t: string, body: string[]) => {
      code.push(`(${title})`, 'G21 G40 G99', home, t, `${s.maxSpeedCode} S${s.maxRpm}`, `G96 S${Math.round(s.cuttingSpeed)} M03`, ...body, 'G97 M09', 'M05', home, 'M01')
      minutes += 0.2
    }

    // ── Roughing ────────────────────────────────────────────────────────────
    if (faceStock > s.finishZ) {
      tool('ROUGH FACE', s.tools.roughOd, [
        `G00 X${num(stockD + 4)} Z10.`,
        `G00 Z${num(faceStock + 1)} M08`,
        `G72 W${num(s.depthOfCut)} R${num(s.retract)}`,
        `G72 P10 Q19 U0. W${num(s.finishZ)} F${num(s.roughFeed)}`,
        'N10 G00 Z0.',
        `G01 X${num(faceEndX)}`,
        `N19 Z${num(faceStock + 1)}`,
        'G00 Z10.',
      ])
      for (let z = faceStock - s.depthOfCut; z > s.finishZ - s.depthOfCut; z -= s.depthOfCut) {
        const at = Math.max(z, s.finishZ)
        pass(at, stockR + 2, at, Math.max(0, faceEndX / 2))
      }
    }

    let odBlocks: string[] | null = null
    let finishOd: [number, number][] = []
    if (od) {
      finishOd = sample(od)
      odBlocks = cycleBlocks(od, 100, 199, stockD)
      tool('ROUGH OUTSIDE', s.tools.roughOd, [
        `G00 X${num(stockD + 4)} Z10.`,
        'G00 Z2. M08',
        `G00 X${num(stockD)}`,
        `G71 U${num(s.depthOfCut)} R${num(s.retract)}`,
        `G71 P100 Q199 U${num(s.finishX)} W${num(s.finishZ)} F${num(s.roughFeed)}`,
        ...odBlocks,
        'G00 Z10.',
      ])
      const lowest = od.start.r + s.finishX / 2
      for (let r = stockR - s.depthOfCut; r > lowest; r -= s.depthOfCut) pass(2, r, reach(finishOd, r - s.finishX / 2, 1) + s.finishZ, r)
      const bottom = Math.min(...finishOd.map(p => p[0]))
      notes.push(`Turns the outside down to Z${round3(bottom)}: keep the jaws and chuck clear of it.`)
    }

    let boreBlocks: string[] | null = null
    let finishBore: [number, number][] = []
    if (idPath) {
      finishBore = sample(idPath)
      const endZ = finishBore.at(-1)![0]
      boreBlocks = cycleBlocks(idPath, 200, 299, 2 * preHoleR)
      tool('ROUGH BORE', s.tools.roughBore, [
        `G00 X${num(2 * preHoleR)} Z10.`,
        'G00 Z2. M08',
        `G71 U${num(s.depthOfCut)} R${num(s.retract)}`,
        `G71 P200 Q299 U-${num(s.finishX)} W${num(s.finishZ)} F${num(s.roughFeed)}`,
        ...boreBlocks,
        'G00 Z10.',
      ])
      for (let r = preHoleR + s.depthOfCut; r < idPath.start.r - s.finishX / 2; r += s.depthOfCut) pass(2, r, Math.max(endZ, reach(finishBore, r + s.finishX / 2, -1)) + s.finishZ, r)
    }

    // ── Finishing ───────────────────────────────────────────────────────────
    const along = (line: [number, number][]) => {
      for (let i = 0; i + 1 < line.length; i++) {
        const [z0, r0] = line[i], [z1, r1] = line[i + 1]
        cutTime(Math.hypot(z1 - z0, r1 - r0), r0 + r1, s.finishFeed)
      }
    }
    cutTime(stockR - Math.max(0, faceEndX / 2), stockR, s.finishFeed)
    tool('FINISH FACE AND OUTSIDE', s.tools.finishOd, [
      `G00 X${num(stockD + 2)} Z10.`,
      'G00 Z0. M08',
      `G01 X${num(faceEndX)} F${num(s.finishFeed)}`,
      'G00 Z2.',
      ...(odBlocks ? [
        `G00 X${num(stockD + 4)} Z5.`,
        `G00 ${s.noseComp ? 'G42 ' : ''}X${num(stockD)} Z2. F${num(s.finishFeed)}`,
        'G70 P100 Q199',
        `G00 ${s.noseComp ? 'G40 ' : ''}X${num(stockD + 4)} Z10.`,
      ] : ['G00 Z10.']),
    ])
    along(finishOd)
    if (boreBlocks) {
      tool('FINISH BORE', s.tools.finishBore, [
        `G00 X${num(2 * preHoleR)} Z10.`,
        'G00 Z5. M08',
        `G00 ${s.noseComp ? 'G41 ' : ''}X${num(2 * preHoleR)} Z2. F${num(s.finishFeed)}`,
        'G70 P200 Q299',
        `G00 ${s.noseComp ? 'G40 ' : ''}Z10.`,
      ])
      along(finishBore)
    }
    code.push('M30', '%')

    const deviation = Math.max(
      odBlocks ? deviationOf(odBlocks, outer, odLimit, 1) : 0,
      boreBlocks ? deviationOf(boreBlocks, bore, boreLimit, -1) : 0,
    )

    const toZ = (z: number) => end === 'A' ? z - part.zMax : part.zMin - z
    const outline = (pieces: Piece[]): [number, number][] => pieces.flatMap(p => Array.from({ length: 9 }, (_, i) => {
      const z = p.z1 + (p.z2 - p.z1) * i / 8
      return [round3(toZ(z)), round3(rAt(p.seg, z))] as [number, number]
    }))
    const inside: [number, number][] = []
    let at = part.zMin
    for (const p of part.inner) {
      if (p.z1 - at > 0.05) inside.push([round3(toZ(at)), 0], [round3(toZ(p.z1)), 0])
      inside.push(...outline([p]))
      at = p.z2
    }
    if (part.zMax - at > 0.05) inside.push([round3(toZ(at)), 0], [round3(toZ(part.zMax)), 0])
    const model: [number, number][] = [...outline(part.outer), ...inside.reverse()]
    notes.push(`Z0 is the finished face on end ${end}. Finished length ${round3(part.length)}.`)
    if (s.noseComp) notes.push('Enter each finishing tool\'s nose radius and tip number in its offset, or G42 / G41 will cut wrong.')

    return { end, code: code.join('\n'), minutes: Math.round(minutes * 100) / 100, stockR, faceStock, preHoleR, model, rough, finishOd, finishBore, notes, deviation }
  })
}
