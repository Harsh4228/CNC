// T-slot and dovetail milling by hand (VMC). The model has no undercut faces to read, so the slot is typed: its throat
// (the opening at the face), its head (the undercut), its depth and, for a dovetail, its wall angle. What this file
// proves is what the typed numbers and the model can prove: the cutter's neck passes the throat, the head fits the slot
// and can reach the sides, the neck is long enough, the throat is already milled in the model, and the cutter gets in
// from an open end or from a hole or pocket that is there. A slot that cannot be cut is refused in plain words.
// Not proven on a machine. The cutter's own sizes come from the tool library (T-slot cutter, dovetail cutter).
import { round3 } from './features'
import { type P2, clearance, inside, polygonOf } from './pockets'
import { type ExtraCtx, type ExtraSide, Block, fail, mouthOpen, rpmFor } from './extra'
import { forSide } from './sideSetup'
import { sideExtent } from './zero'
import { type UndercutParams } from './undercutKinds'

const RAD = Math.PI / 180

/** Sizes worked out from what was typed; shared by the cutting and by the tests */
export interface UndercutPlan {
  dovetail: boolean
  /** Width of the finished slot at its widest (T-slot head, dovetail floor) */
  wide: number
  /** Height of the zone the head cuts: from the slot floor up to the bottom of the throat */
  headHeight: number
  /** Tip heights (Z) of each level, and sideways offsets of each pass, from the centre line */
  levels: number[]
  offsets: number[]
}

/** The refusals about the cutter against the slot: pure numbers, no model. Returns a plain sentence, or null when the cutter can make the slot. */
export function cutterProblem(kind: 'T_SLOT' | 'DOVETAIL', head: number, u: UndercutParams): string | null {
  const { neckDia, headThick, neckLength, throatWidth: throat, depth } = u
  if (neckDia >= head) return `the neck (Ø${neckDia}) must be thinner than the head (Ø${head}). Check the cutter in the tool library.`
  if (kind === 'T_SLOT') {
    const wide = u.headWidth, tDepth = u.throatDepth
    if (!wide || !tDepth) return 'give the width of the slot head and the depth of the throat above it.'
    if (wide <= throat) return `the head (${wide} mm) must be wider than the throat (${throat} mm), or there is no undercut. Use a normal slot.`
    if (tDepth < 0.5 || tDepth >= depth) return `the throat is ${tDepth} mm deep but the slot is ${depth} mm deep: the throat must be at least 0.5 mm and shallower than the slot.`
    if (neckDia > throat - 0.2) return `the neck (Ø${neckDia}) does not pass the throat (${throat} mm wide): it needs 0.1 mm each side. Use a cutter with a thinner neck, or a wider throat.`
    if (head > wide + 1e-6) return `the cutter head (Ø${head}) is wider than the slot head (${wide} mm). Use a smaller cutter.`
    const slack = throat - neckDia - 0.2
    if (wide > head + slack + 1e-6) return `this cutter cannot make a slot head ${wide} mm wide: its head is Ø${head} and it can move only ${round3(slack / 2)} mm each way before the neck touches the throat, so the widest head is ${round3(head + slack)} mm. Use a bigger head or a thinner neck.`
    const headHeight = depth - tDepth
    if (headThick > headHeight + 1e-6) return `the cutter head is ${headThick} mm thick but the slot head is only ${round3(headHeight)} mm high (${depth} deep less ${tDepth} for the throat). Use a thinner head, or make the head higher.`
    if (neckLength < depth - headThick + 0.5) return `the neck is ${neckLength} mm long. To cut the bottom of a ${depth} mm deep slot with a ${headThick} mm head, it must be at least ${round3(depth - headThick + 0.5)} mm, or the thick part of the cutter would hit the face.`
    return null
  }
  const angle = u.angle
  if (!angle) return 'give the dovetail angle.'
  if (angle < 5 || angle > 75) return `a dovetail angle of ${angle}° is not usual (5° to 75° from straight down). Check the number.`
  if (!u.flankAngle) return 'the cutter has no flank angle saved. Add it in the tool library (dovetail cutter).'
  if (Math.abs(u.flankAngle - angle) > 0.5) return `the cutter flank is ${u.flankAngle}° but the dovetail wall is ${angle}°. They must match within 0.5°. Use a ${angle}° dovetail cutter.`
  const floorWidth = throat + 2 * depth * Math.tan(angle * RAD)
  if (head > floorWidth + 1e-6) return `the cutter (Ø${head} at the tip) is wider than the floor of the dovetail (${round3(floorWidth)} mm). Use a smaller cutter.`
  if (headThick < depth - 1e-6) return `the cutting height of the cutter (${headThick} mm) is less than the depth of the dovetail wall (${depth} mm). Use a cutter with a longer cutting flank.`
  const slack = throat - neckDia - 0.2
  if (slack < 0) return `the neck (Ø${neckDia}) does not pass the opening (${throat} mm wide): it needs 0.1 mm each side. Use a cutter with a thinner neck, or a wider opening.`
  if (floorWidth - head > slack + 1e-6) return `this cutter (Ø${head}) cannot reach both walls of the dovetail (floor ${round3(floorWidth)} mm): the neck would touch the opening. Use a cutter with a bigger tip diameter, or a thinner neck.`
  return null
}

/** Z levels of the head (bottom first) and the sideways offsets of the passes */
export function undercutPlan(kind: 'T_SLOT' | 'DOVETAIL', head: number, u: UndercutParams, topZ: number): UndercutPlan {
  const dovetail = kind === 'DOVETAIL'
  const wide = dovetail ? u.throatWidth + 2 * u.depth * Math.tan((u.angle ?? 0) * RAD) : u.headWidth ?? u.throatWidth
  const floorZ = round3(topZ - u.depth)
  const headHeight = dovetail ? u.depth : u.depth - (u.throatDepth ?? 0)
  const levels = [floorZ]
  if (!dovetail) {
    // The head cuts a band as thick as the cutter head; further bands are 20 % overlapped, up to the roof of the head
    const last = round3(topZ - (u.throatDepth ?? 0) - u.headThick)
    while (levels[levels.length - 1] < last - 1e-6) levels.push(round3(Math.min(levels[levels.length - 1] + 0.8 * u.headThick, last)))
  }
  const m = (wide - head) / 2
  const count = Math.max(2, Math.ceil((wide - head) / (0.5 * head)) + 1)
  const offsets = m < 0.025 ? [0] : Array.from({ length: count }, (_, k) => round3(-m + (2 * m * k) / (count - 1)))
  return { dovetail, wide, headHeight, levels, offsets }
}

export function undercut(c: ExtraCtx): ExtraSide[] {
  const { op, at, base: s } = c
  const kind = op.kind as 'T_SLOT' | 'DOVETAIL'
  const u = op.undercut
  if (!u) return fail(at, 'give the slot: its position, the throat width, the depth and the cutter.')
  const name = kind === 'T_SLOT' ? 'T-slot cutter' : 'dovetail cutter'
  const side = op.side
  if (!side) return fail(at, 'choose the side of the outer face the slot is cut in.')
  if (c.part.turned) return fail(at, 'this is a turned part: there is no flat face to cut a straight T-slot or dovetail in.')
  const head = op.toolDia
  if (!head) return fail(at, `give the ${name} head diameter.`)
  const why = cutterProblem(kind, head, u)
  if (why) return fail(at, why)
  if (u.depth > c.part.length - 1) return fail(at, `the slot is ${u.depth} mm deep but the part is only ${round3(c.part.length)} mm thick: it would break through. Make it shallower.`)

  const topZ = c.tops[side]
  const plan = undercutPlan(kind, head, u, topZ)
  const floorZ = round3(topZ - u.depth)
  const headTopZ = round3(topZ - (plan.dovetail ? u.depth : u.throatDepth!) )   // the bottom of the throat
  const tDepth = plan.dovetail ? u.depth : u.throatDepth!
  const axis = u.axis === 'X' ? 0 : 1
  const ext = sideExtent(c.part.extentBy[side], side)
  const [lo, hi] = axis === 0 ? ext.x : ext.y
  const [alo, ahi] = axis === 0 ? ext.y : ext.x
  const AX = u.axis, CR = AX === 'X' ? 'Y' : 'X'
  const dir = Math.sign(u.to - u.from)
  if (!dir) return fail(at, 'the slot starts and stops at the same place. Give its start and end along it.')
  const pt = (along: number, off = 0): P2 => (axis === 0 ? [along, u.across + off] : [u.across + off, along])
  const half = plan.wide / 2

  // Sides of the part: the head must stay inside it
  if (u.across - half < alo + 1 || u.across + half > ahi - 1) return fail(at, `the slot head would break out of the side of the part (${CR} ${round3(u.across - half)} to ${round3(u.across + half)}, the part is ${CR} ${round3(alo)} to ${round3(ahi)}). Keep 1 mm of wall.`)
  const endEdge = u.to + dir * head / 2
  if (endEdge < lo + 1 || endEdge > hi - 1) return fail(at, `the slot would break out of the far end of the part (its end is at ${AX}${round3(endEdge)}, the part is ${AX} ${round3(lo)} to ${round3(hi)}). Keep 1 mm of wall.`)

  // How the cutter gets in
  let reliefHole: { x: number; y: number; dia: number } | null = null
  let reliefPocket: object | null = null
  if (u.entry === 'OPEN_END') {
    const outside = dir > 0 ? u.from <= lo - head / 2 - 0.5 : u.from >= hi + head / 2 + 0.5
    if (!outside) return fail(at, `for an entry from an open end, the cutter must start outside the part: at ${AX}${round3(dir > 0 ? lo - head / 2 - 0.5 : hi + head / 2 + 0.5)} or beyond (it starts at ${AX}${u.from}). Or choose "relief" and make a hole or pocket for it.`)
  } else {
    if (u.from < lo + head / 2 + 1 || u.from > hi - head / 2 - 1) return fail(at, `the relief at the slot start (${AX}${u.from}) is too near the end of the part for the Ø${head} head.`)
    const p0 = pt(u.from)
    const rh = c.part.holes.find(h => h.side === side && h.dia >= head + 0.4 - 1e-6 && Math.hypot(h.x - p0[0], h.y - p0[1]) + head / 2 + 0.2 <= h.dia / 2 + 1e-6
      && h.bottom <= floorZ + 0.01 && mouthOpen(c, h, side))
    const rp = c.cut(side).find(p => !p.open && p.floor <= floorZ + 0.01 && (p.top >= topZ - 0.01) && (() => { const r = p.loops.map(polygonOf); return inside(p0, r) && clearance(p0, r) >= head / 2 + 0.2 })())
    if (rh) reliefHole = rh; else if (rp) reliefPocket = rp
    else return fail(at, `there is no relief at the slot start (X${p0[0]} Y${p0[1]}) for the head to drop into. Drill a hole of Ø${round3(head + 0.4)} or more, or mill a pocket at least ${round3(head + 0.4)} mm wide, ${u.depth} mm deep or more, with an operation placed BEFORE this one in the list.`)
  }

  // The throat must be in the model, milled by an earlier operation: it is what the neck passes through
  const rings = c.cut(side).filter(p => (p.open || p.top >= topZ - 0.05) && p.floor <= topZ - tDepth + 0.01)
    .map(p => ({ r: p.loops.map(polygonOf), p }))
  const steps = Math.max(2, Math.ceil(Math.abs(u.to - u.from) / 1.5))
  for (let k = 0; k <= steps; k++) {
    const a = u.from + (u.to - u.from) * k / steps
    const p = pt(a)
    if (a < lo - 0.01 || a > hi + 0.01) continue                                                          // air outside the part
    if (reliefHole && Math.hypot(p[0] - reliefHole.x, p[1] - reliefHole.y) <= reliefHole.dia / 2 - 0.05) continue
    const nearEnd = Math.abs(a - u.to) < throatEnd(u)
    const ok = rings.some(({ r }) => inside(p, r) && (nearEnd || clearance(p, r) >= (u.throatWidth - 0.2) / 2))
    if (!ok) return fail(at, `the throat is not there: at X${round3(p[0])} Y${round3(p[1])} no slot ${u.throatWidth} mm wide and at least ${round3(tDepth)} mm deep has been milled by an earlier operation. Mill the throat slot first (an end mill ${round3(Math.max(1, u.throatWidth - 0.1))} mm or a little smaller), then put this operation after it.`)
  }

  // The head zone must not run into a hole or a deeper pocket that is not the slot itself
  const x0 = Math.min(u.from, u.to) - head / 2, x1 = Math.max(u.from, u.to) + head / 2
  const rect = (a: number, off: number): P2 => pt(a, off)
  for (const h of c.part.holes) {
    if (h.side !== side || h === (reliefHole as unknown)) continue
    if (h.bottom >= headTopZ - 0.01 || h.top <= floorZ + 0.01) continue                                   // not in the head's height band
    const cx = axis === 0 ? h.x : h.y, cy = axis === 0 ? h.y : h.x
    const dx = Math.max(x0 - cx, 0, cx - x1), dy = Math.max(u.across - half - cy, 0, cy - (u.across + half))
    if (Math.hypot(dx, dy) < h.dia / 2) return fail(at, `the slot head would cut into the Ø${h.dia} hole at X${h.x} Y${h.y}. Move the slot or the hole.`)
  }
  for (const p of c.part.pockets) {
    if (p.side !== side || p === reliefPocket || p.floor >= headTopZ - 0.01 || p.top <= floorZ + 0.01) continue
    if (c.cut(side).includes(p) && rings.some(x => x.p === p)) continue
    const r = p.loops.map(polygonOf)
    for (let a = x0; a <= x1; a += 2) for (let off = -half; off <= half; off += Math.max(1, half / 3)) {
      if (inside(rect(a, off), r)) return fail(at, `the slot head would cut into a pocket that is ${round3(topZ - p.floor)} mm deep (near X${round3(rect(a, off)[0])} Y${round3(rect(a, off)[1])}). Move the slot.`)
    }
  }

  const rpm = rpmFor(c, head, s.millSpeed * 0.7, 4000)
  // Full-width cutting with a form cutter: half the usual chip load
  const feed = op.feed ?? Math.max(1, Math.round(rpm * s.flutes * s.feedPerTooth * 0.5))
  const plunge = Math.max(1, Math.round(feed / 2))
  const b = new Block(forSide(s, side), topZ)
  const title = `${name.toUpperCase()} ${round3(head)} NECK ${round3(u.neckDia)}`
  b.tool(op.toolNo, title, rpm, () => {
    b.note(`${kind === 'T_SLOT' ? 'T-SLOT' : 'DOVETAIL'} ${AX} ${u.entry === 'OPEN_END' ? 'FROM AN OPEN END' : 'FROM A RELIEF'}`)
    for (const z of plan.levels) {
      for (const off of plan.offsets) {
        const start = pt(u.from, off), end = pt(u.to, off)
        b.moveTo(start, topZ)
        // Down in air: outside the part (open end) or through the relief, to 1 mm over the level, then onto it
        b.rapidZ(round3(z + 1))
        b.line(start, plunge, z)
        b.line(end, feed)
        b.rapidXY(start)
      }
    }
    b.paths.push([pt(u.from), pt(u.to)])
  })
  const corner = (a: number, off: number) => pt(a, off)
  b.outlines.push([corner(x0, -half), corner(x1, -half), corner(x1, half), corner(x0, half)])
  b.notes.push(`${kind === 'T_SLOT' ? `T-slot: throat ${u.throatWidth} wide, head ${u.headWidth} wide` : `Dovetail ${u.angle}°: opening ${u.throatWidth} wide, floor ${round3(plan.wide)} wide`}, ${u.depth} mm deep, ${plan.levels.length} level(s) of ${plan.offsets.length} pass(es) with the Ø${round3(head)} ${name} (neck Ø${u.neckDia}, ${kind === 'T_SLOT' ? `head ${u.headThick} thick, ` : ''}neck ${u.neckLength} long). Entry ${u.entry === 'OPEN_END' ? `from the open end at ${AX}${u.from}` : `through the relief at ${AX}${u.from}`}.`)
  b.notes.push(`The cutter works on the centre line ${CR}${u.across} from ${AX}${u.from} to ${AX}${u.to}, at the feed ${feed} (half the normal chip load: the head cuts full width). Check the cutter's own sizes on the real tool before running; a dovetail is cut in one full-depth pass per side, so rough most of it first if the wedge is large.`)
  b.notes.push(`Only what the numbers and the model prove is checked: the neck passes the throat, the head fits, the neck is long enough, the throat is milled, the way in is open. The cutter's shank and holder are not checked against the part.`)
  return [b.result(side)]
}

/** The closed end of the throat: the cutter centre may be nearer the end wall than half the throat width */
const throatEnd = (u: UndercutParams) => u.throatWidth / 2 + 0.05
