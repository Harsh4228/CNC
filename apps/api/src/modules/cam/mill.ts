// Holes and pockets → VMC programs (Fanuc or Siemens): face milling, closed pockets and slots with an end mill,
// then spot drilling, drilling and tapping. One program per side; X0 Y0 is the part's axis and Z0 the outermost
// face on that side. Nothing assumes that metal above a hole is already gone.
import type { Hole } from './features'
import { round3 } from './features'
import { rotaryProgram } from './rotary'
import { type Move, type MillOptions, finishPlan, linkIsFree, helixMoves, helixSpot, helixStart, trochoidal } from './millOptions'
import { type P2, type Pocket, type PocketPath, type Seg2, along, circleLoop, dist, inside, offsetLoop, openPath, pocketPath, polygonOf, reverse } from './pockets'

export interface Tap { holeDia: number; name: string; pitch: number; drillDia: number }
export interface MillSettings {
  dialect: 'FANUC' | 'SIEMENS'
  /** Work offset word: 54 for G54 (the default) … 59 */
  workOffset?: number
  /** Height of the outermost face above Z0 when the person moved Z0 down (zero.ts); 0 = Z0 is the outer face */
  topZ?: number
  /** The header line that says where X0 Y0 Z0 is, when it is not the part axis and outer face */
  zeroNote?: string
  programNo: number
  spot: boolean
  drillSpeed: number
  tapSpeed: number
  safeZ: number
  taps: Tap[]
  /** End mills the shop has; the largest that fits each pocket is used */
  endMills: number[]
  stepDown: number
  /** Share of the cutter diameter between two passes */
  stepOver: number
  millSpeed: number
  feedPerTooth: number
  flutes: number
  /** Left on the walls for the finishing pass */
  allowance: number
  /** Holes bigger than this are milled round instead of drilled */
  maxDrill: number
  face: { on: boolean; dia: number; stock: number }
  /** The A axis for radial holes: its zero, and whether it turns the other way */
  rotary: { offset: number; reverse: boolean }
  /** Contour loops of pockets, steps and chamfers run the other way round: conventional milling. Left out: climb milling (what the module always did) */
  conventional?: boolean
  /** Deep-hole drilling (by hand): the deepest hole, in diameters, for a plain drill and for a coolant-through drill. Shop settings, not published limits. */
  deepDrill?: { maxRatio: number; maxRatioCoolant: number }
}

export interface DrillProgram {
  side: 'A' | 'B' | 'R'
  code: string
  minutes: number
  holes: number
  tools: string[]
  notes: string[]
  /** Pocket outlines and the cutter's path, to draw */
  outlines: P2[][]
  paths: P2[][]
  /** The pockets and round holes this program really milled */
  milled: Pocket[]
}

/** One operation chosen by hand (manual.ts): only that kind of cutting, with the person's tool and values */
export interface ByHandOp {
  kind: 'FACE' | 'MILL' | 'SPOT' | 'DRILL' | 'TAP' | 'REAM' | 'BORE' | 'CSINK' | 'CHAMFER'
  toolNo: number
  /** Chamfer: its width at the face (mm) and the tool's flat tip diameter (a 90° chamfer mill) */
  chamfer?: number
  tip?: number
  /** Milling: cut the finished walls only (the pocket is roughed by another operation) */
  walls?: boolean
  /** Peck depth of a drill (mm); dwell at the bottom (s); fine boring shift (mm); countersink diameter (90°); tapping left hand */
  peck?: number
  dwell?: number
  shift?: number
  csDia?: number
  leftHand?: boolean
  rpm?: number
  feed?: number
  /** Milled by earlier operations: only these count as already open */
  cut: Pocket[]
  /** Every pocket and counterbore of the model, cut or not: what may lie over a face of a turned part */
  above: Pocket[]
  /** The side a face milling operation works on */
  faceSide?: 'A' | 'B'
  /** Milling: helical entry, lead-in / lead-out, cutter compensation, trochoidal slots (millOptions.ts) */
  opts?: MillOptions
}

/** The part's size across the axis, for face milling */
export interface Extent { x: [number, number]; y: [number, number] }

export const num = (n: number) => {
  const s = (Math.round(n * 1000) / 1000 || 0).toFixed(3).replace(/0+$/, '')
  return s === '-0.' ? '0.' : s
}

/** How far over its starting height a drill or tap begins to feed */
export const R_PLANE = 2

interface Op { kind: 'SPOT' | 'DRILL' | 'TAP' | 'REAM' | 'BORE' | 'CSINK'; label: string; dia: number; pitch?: number; holes: { h: Hole; z: number }[] }
interface Milled { pocket: Pocket; path: PocketPath; name: string }

/**
 * `block` is the size of a part that is not turned. On a turned part the lathe has already made every end face; on
 * a block, a lower face may still be under metal this program does not cut.
 */
export function drillPrograms(holes: Hole[], s: MillSettings, name: string, pockets: Pocket[] = [], block?: Extent, radius = 0, hand?: ByHandOp): DrillProgram[] {
  const programs = sidePrograms(holes, s, name, pockets, block, hand)
  const side = radius > 0 ? rotaryProgram(holes, s, name, radius, s.programNo + 2) : null
  return side ? [...programs, side] : programs
}

function sidePrograms(holes: Hole[], s: MillSettings, name: string, pockets: Pocket[], block?: Extent, hand?: ByHandOp): DrillProgram[] {
  const clean = name.replace(/[^A-Za-z0-9 ._-]/g, ' ').slice(0, 40).toUpperCase()
  const mills = [...new Set(s.endMills)].sort((a, b) => b - a)
  const fit = (pocket: Pocket) => {
    for (const dia of mills) {
      const path = pocket.open ? openPath(pocket, dia, s.stepOver, s.allowance) : pocketPath(pocket, dia, s.stepOver, s.allowance)
      // Conventional milling: the same loops, walked the other way round (the cutter turns clockwise, M03)
      if (path) return s.conventional ? { ...path, semi: path.semi.map(reverse), finish: path.finish.map(reverse) } : path
    }
    return null
  }

  return (['A', 'B'] as const).flatMap((side, sideIndex) => {
    const notes: string[] = []
    const T = s.topZ ?? 0
    const onSide = holes.filter(h => h.side === side)
    // Counterbores and holes too big to drill are milled as round pockets
    const counterbore = (h: Hole) => !!h.note?.startsWith('Counterbore')
    const big = (h: Hole) => !h.note && h.dia > s.maxDrill
    // By hand, every hole given to a milling operation is bored round with the end mill
    const toMill = (h: Hole) => hand ? hand.kind === 'CHAMFER' ? !h.note : hand.kind === 'MILL' && (counterbore(h) || !h.note) : counterbore(h) || big(h)
    const round = onSide.filter(toMill).map(h => ({
      hole: h, pocket: { side, top: h.top, floor: h.bottom, through: h.through && (hand ? !counterbore(h) : big(h)), loops: [circleLoop([h.x, h.y], h.dia / 2)] } as Pocket,
    }))
    const here = hand ? (hand.kind === 'MILL' ? [] : onSide.filter(h => !h.note)) : onSide.filter(h => !h.note && !big(h))

    const milled: Milled[] = []
    const chamfering = hand?.kind === 'CHAMFER'
    // Steps and open slots first, the highest first: a pocket may lie in the floor of one
    const inOrder = pockets.filter(p => p.side === side).sort((a, b) => Number(!a.open) - Number(!b.open) || (a.open ? b.floor - a.floor : b.top - a.top))
    for (const [i, pocket] of (chamfering ? [] : inOrder).entries()) {
      const path = fit(pocket)
      const label = `${pocket.open ? 'Step / open slot' : 'Pocket'} ${i + 1} (${round3((pocket.open ? T : pocket.top) - pocket.floor)} deep${pocket.through ? ', through' : ''})`
      if (path) milled.push({ pocket, path, name: label })
      else notes.push(`${label} is NOT milled: none of the end mills fits it.`)
      if (path?.left) notes.push(`${label}: part of the floor is out of this cutter's reach (corners or narrow places). Check it.`)
    }
    for (const { hole, pocket } of (chamfering ? [] : round)) {
      const path = fit(pocket)
      const where = `Ø${hole.dia} at X${hole.x} Y${hole.y}`
      if (path) {
        milled.push({ pocket, path, name: where })
        notes.push(`${where}: ${counterbore(hole) ? 'counterbore' : hand ? 'bored round,' : 'too big to drill, so it is'} milled with the ${path.tool} mm end mill.`)
      } else notes.push(`${where} is NOT cut: none of the end mills fits it.`)
    }
    for (const h of onSide.filter(x => x.note)) notes.push(`Ø${h.dia} at X${h.x} Y${h.y}: ${h.note}`)

    const face = s.face.on && block && (hand ? side === hand.faceSide : side === 'A' || here.length || milled.length) ? s.face : null
    // With nothing to cut, the reasons are still handed back
    if (!here.length && !milled.length && !face && !notes.length && !chamfering) return []
    if (side === 'B') notes.push('Side B: the part is turned over about its X axis.')

    const fanuc = s.dialect === 'FANUC'
    const note = (text: string) => fanuc ? `(${text.replace(/[()]/g, ' ')})` : `; ${text}`
    const programNo = s.programNo + sideIndex
    const code: string[] = fanuc ? ['%', `O${String(programNo).padStart(4, '0')} (${clean} - SIDE ${side} MILLING AND DRILLING)`] : [`; ${clean} - SIDE ${side} MILLING AND DRILLING`]
    code.push(note(s.zeroNote ?? `X0 Y0 = PART AXIS, Z0 = OUTER FACE OF SIDE ${side}`), fanuc ? 'G21 G17 G40 G49 G80 G90 G94' : 'G71 G17 G40 G90 G94')
    let minutes = 0
    const tools: string[] = []
    const paths: P2[][] = []

    /* ── Milling (before drilling: a hole in a pocket floor is only open once the pocket is cut) ── */
    const millTool = (title: string, dia: number, body: (feed: number) => void) => {
      const t = hand?.toolNo ?? tools.length + 1
      tools.push(`T${t} ${title}`)
      const rpm = hand?.rpm ?? Math.round(Math.min(6000, 1000 * s.millSpeed / (Math.PI * dia)))
      const feed = hand?.feed ?? Math.max(1, Math.round(rpm * s.flutes * s.feedPerTooth))
      code.push(note(`T${t} = ${title}`), fanuc ? `T${t} M06` : `T${t} M6`)
      if (fanuc) code.push(`G${s.workOffset ?? 54} G00 X0. Y0.`, `S${rpm} M03`, `G43 Z${num(s.safeZ)} H${t} M08`)
      else code.push(`S${rpm} M3`, `G${s.workOffset ?? 54} G0 X0. Y0.`, `Z${num(s.safeZ)} D1 M8`)
      body(feed)
      code.push(`G00 Z${num(s.safeZ)} M09`, 'M05', ...(fanuc ? ['G91 G28 Z0.', 'G90', 'M01'] : ['M1']))
      minutes += 0.2
    }
    const rapid = (p: P2) => code.push(`G00 X${num(p[0])} Y${num(p[1])}`)
    let at: P2 = [0, 0], z = s.safeZ
    const line = (p: P2, feed: number, to = z, words = '') => {
      code.push(`G01${words ? ` ${words}` : ''}${dist(at, p) > 1e-6 ? ` X${num(p[0])} Y${num(p[1])}` : ''}${Math.abs(to - z) > 1e-6 ? ` Z${num(to)}` : ''} F${feed}`)
      minutes += Math.hypot(dist(at, p), to - z) / feed
      at = p; z = to
    }
    const arc = (seg: Seg2, feed: number, to = z) => {
      const { c, r, ccw } = seg.arc!
      code.push(`${ccw ? 'G03' : 'G02'} X${num(seg.to[0])} Y${num(seg.to[1])}${Math.abs(to - z) > 1e-6 ? ` Z${num(to)}` : ''} I${num(c[0] - seg.from[0])} J${num(c[1] - seg.from[1])} F${feed}`)
      let turn = Math.atan2(seg.to[1] - c[1], seg.to[0] - c[0]) - Math.atan2(seg.from[1] - c[1], seg.from[0] - c[0])
      turn = ((ccw ? turn : -turn) + 4 * Math.PI) % (2 * Math.PI)
      minutes += r * turn / feed
      at = seg.to; z = to
    }
    /** Moves from millOptions.ts: lines and arcs, some going down at the plunge rate, some with G41 / G40 words */
    const play = (moves: Move[], feed: number, plunge: number) => {
      for (const m of moves) {
        if (m.seg.arc) arc(m.seg, m.slow ? plunge : feed, m.z ?? z)
        else line(m.seg.to, m.slow ? plunge : feed, m.z ?? z, m.words)
      }
    }
    const follow = (path: Seg2[], feed: number) => { for (const seg of path) seg.arc ? arc(seg, feed) : line(seg.to, feed) }
    /** Up out of the part, across, and down to just over `above` */
    const moveTo = (p: P2, above: number) => {
      code.push(`G00 Z${num(T + R_PLANE + (face?.stock ?? 0))}`)
      rapid(p)
      code.push(`G00 Z${num(above + 1)}`)
      at = p; z = above + 1
    }

    if (face) {
      millTool(`FACE MILL ${round3(face.dia)}`, face.dia, (feed) => {
        const reach = face.dia / 2 + 2
        const [y0, y1] = side === 'A' ? block!.y : [-block!.y[1], -block!.y[0]]
        const lanes = Math.max(1, Math.ceil((y1 - y0) / (face.dia * 0.7)) + 1)
        const levels = Math.max(1, Math.ceil(face.stock / s.stepDown))
        for (let k = 1; k <= levels; k++) {
          const depth = face.stock - face.stock * k / levels
          for (let i = 0; i < lanes; i++) {
            const y = lanes === 1 ? (y0 + y1) / 2 : y0 + (y1 - y0) * i / (lanes - 1)
            const ends: [number, number] = [block!.x[0] - reach, block!.x[1] + reach]
            moveTo([ends[0], y], face.stock)
            line([ends[0], y], feed, depth)
            line([ends[1], y], feed)
          }
        }
      })
      notes.push(`Faces the top from ${face.stock} mm of stock down to Z0. Keep clamps below the face and clear of the cutter's overrun.`)
    }

    const runs: Milled[][] = []
    for (const m of milled) {
      if (runs.at(-1)?.[0].path.tool === m.path.tool) runs[runs.length - 1].push(m)
      else runs.push([m])
    }
    /** Already open down to this height over the pocket, by something cut before it */
    // By hand the order is the person's, so a lower face counts as open only when an earlier cut really opened it
    // (on a turned part the lathe made the faces, so only a pocket or counterbore of the model can cover one)
    const openedTo = (m: Milled, k: number) => (!block && !hand) || m.pocket.top > T - 0.01
      || (!block && !hand!.above.some(p => p.side === side && p !== m.pocket && Math.abs(p.floor - m.pocket.top) < 0.01 && inside(m.pocket.loops[0][0].from, p.loops.map(polygonOf))))
      || [...(hand?.cut.filter(p => p.side === side) ?? []), ...milled.slice(0, k).map(o => o.pocket)]
        .some(p => Math.abs(p.floor - m.pocket.top) < 0.01 && inside(m.pocket.loops[0][0].from, p.loops.map(polygonOf)))
    if (chamfering) {
      const c = hand!.chamfer ?? 0, tip = hand!.tip ?? 0
      const ready: { pocket: Pocket; loops: Seg2[][] }[] = []
      const todo = [
        ...inOrder.filter(p => !p.open).map((pocket, i) => ({ pocket, label: `Pocket ${i + 1}` })),
        ...round.map(({ hole, pocket }) => ({ pocket, label: `Ø${hole.dia} at X${hole.x} Y${hole.y}` })),
      ]
      for (const { pocket, label } of todo) {
        const loops = pocket.loops.map(l => offsetLoop(l, tip / 2)).map(l => l && s.conventional ? reverse(l) : l)
        if (!loops.every((l): l is Seg2[] => !!l && l.length > 0)) notes.push(`${label} is NOT chamfered: the tool tip Ø${tip} does not fit inside it.`)
        else if (pocket.top - pocket.floor < c + 0.2) notes.push(`${label} is NOT chamfered: it is not deeper than the chamfer.`)
        else if (!openedTo({ pocket } as Milled, 0)) notes.push(`${label} is NOT chamfered: its face is not open yet. Mill what covers it first.`)
        else ready.push({ pocket, loops })
      }
      if (ready.length) {
        millTool(`CHAMFER MILL ${round3(tip)}`, tip + 2 * c, (feed) => {
          const plunge = Math.max(1, Math.round(feed / 3))
          for (const { pocket, loops } of ready) {
            for (const loop of loops) {
              moveTo(loop[0].from, pocket.top)
              line(loop[0].from, plunge, pocket.top - c)
              follow(loop, feed)
              paths.push(loop.flatMap(seg => along(seg, 1)))
            }
          }
        })
        notes.push(`Chamfer ${c} mm: a 90° chamfer mill with a flat tip of Ø${tip}, tip at ${c} mm below the face, centre ${tip / 2} mm from the wall. Set the tool length to the tip.`)
      }
    }

    for (const run of runs) {
      const dia = run[0].path.tool
      millTool(`END MILL ${round3(dia)}`, dia, (feed) => {
        const plunge = Math.max(1, Math.round(feed / 3))
        for (const m of run) {
          const { pocket, path, name: label } = m
          code.push(note(label))
          const bottom = pocket.floor - (pocket.through ? 1 : 0)
          const o = hand?.opts, closed = !pocket.open
          // Options (millOptions.ts): each falls back to the plain path, with a note, when it cannot be made safely
          const said = new Set<string>()
          const say = (text: string) => { if (!said.has(text)) { said.add(text); notes.push(`${label}: ${text}`) } }
          const troch = o?.trochoidal && closed && !hand?.walls ? trochoidal(pocket, dia, s.allowance, !!s.conventional, o.helix?.angle ?? 3, s.stepDown) : null
          const loops = troch && 'why' in troch ? (say(`trochoidal path not used, ${troch.why}.`), null) : troch
          if (loops) say(`trochoidal clearing: ${loops.count} loops of path Ø${round3(2 * loops.rho)}, climb or conventional as the pocket, step ${round3(0.15 * dia)} mm along the slot.`)
          const spots = new Map<string, ReturnType<typeof helixSpot>>()
          // Helical entry: the row with the most room first, then outward both ways; each row beside one just cut is reached at depth
          let rowList = path.rows
          if (o?.helix && closed && !loops) {
            for (const [from, to] of path.rows) spots.set(`${from}|${to}`, helixSpot(pocket, [from, to], dia, s.allowance, o.helix.dia))
            const best = path.rows.reduce((b, [from, to], i) => (spots.get(`${from}|${to}`)?.rho ?? -1) > (spots.get(`${path.rows[b][0]}|${path.rows[b][1]}`)?.rho ?? -1) ? i : b, 0)
            rowList = [...path.rows.slice(0, best + 1).reverse(), ...path.rows.slice(best + 1)]
          }
          // Where the metal may begin: the pocket's own mouth only when that is certainly open
          const top = openedTo(m, milled.indexOf(m)) ? pocket.top : T
          const depth = top - bottom
          const levels = Math.max(1, Math.ceil(depth / s.stepDown - 1e-9))
          let above = top
          for (let k = 1; k <= levels; k++) {
            const level = k === levels ? bottom : top - depth * k / levels
            if (loops) {
              moveTo(loops.start, above)
              play(loops.down(above + 1, level)!, feed, plunge)
              play(loops.loops, feed, plunge)
            }
            let cutHere = !!loops
            for (const [from, to] of hand?.walls || loops ? [] : rowList) {
              // Beside a row already cut at this height the cutter moves over at depth: no entry needed
              if (o?.helix && closed && cutHere) {
                const [near, far] = dist(at, from) <= dist(at, to) ? [from, to] : [to, from]
                if (dist(at, near) <= dia && linkIsFree(pocket, at, near, dia, s.allowance)) { line(near, feed); line(far, feed); continue }
              }
              cutHere = true
              const key = `${from}|${to}`
              const spot = o?.helix && closed ? spots.get(key) : null
              const spin = spot ? helixMoves(spot, above + 1, level, !s.conventional, o!.helix!.angle) : null
              if (spot && spin) {
                moveTo(helixStart(spot), above)
                play(spin, feed, plunge)
                line(spot.c, feed); line(from, feed); line(to, feed)
                continue
              }
              if (o?.helix && closed) say('no room for a helical entry here (the ring needs a clear circle of the cutter plus its path), so it is ramped in.')
              moveTo(from, above)
              if (dist(from, to) >= dia) {
                // Ramp down along the row, then clean the ramp on the way back and forward
                line(to, plunge, level); line(from, feed); line(to, feed)
              } else {
                line(from, plunge, level)
                if (dist(from, to) > 0.01) line(to, feed)
              }
            }
            for (const loop of hand?.walls ? [] : path.semi) {
              moveTo(loop[0].from, above)
              line(loop[0].from, plunge, level)
              follow(loop, feed)
            }
            // A slot with no room to clear is cut by the wall pass at every depth
            if (!hand?.walls && !pocket.open && !path.rows.length && !path.semi.length) for (const loop of path.finish) { moveTo(loop[0].from, above); line(loop[0].from, plunge, level); follow(loop, feed) }
            above = level
          }
          // Walls on size, in steps no deeper than the cutter is wide
          const passes = Math.max(1, Math.ceil(depth / dia))
          // Lead-in / lead-out and G41 / G42 for the walls of a closed pocket, planned once for every loop
          const plans = o?.lead && closed ? path.finish.map((loop, li) => {
            if (!path.rows.length && !hand?.walls) return { why: 'the pocket is too narrow to clear first' }
            const wall = s.conventional ? reverse(pocket.loops[li]) : pocket.loops[li]
            return finishPlan({ loop, wall, pocket, tool: dia, allowance: s.allowance, sg: s.conventional ? -1 : 1, lead: o.lead!, comp: o.comp, dialect: s.dialect })
          }) : []
          for (const plan of plans) say('why' in plan ? `lead-in / lead-out ${o?.comp ? 'and compensation ' : ''}not used on one wall, ${plan.why}; it is cut without.` : `walls: ${plan.note}.`)
          for (let k = 1; k <= passes; k++) {
            const level = k === passes ? bottom : top - depth * k / passes
            for (const [li, loop] of path.finish.entries()) {
              const plan = plans[li]
              if (plan && !('why' in plan)) {
                moveTo(plan.plunge, top)
                line(plan.plunge, plunge, level)
                play(plan.moves, feed, plunge)
                continue
              }
              if (pocket.open) {
                // Fed down from over the part, then straight along the wall
                moveTo(loop[0].from, top)
                line(loop[0].from, plunge, level)
                follow(loop, feed)
                continue
              }
              // Come in from the cleared side, at the middle of the longest straight wall when there is one
              const i = loop.reduce((best, seg, j) => !seg.arc && (loop[best].arc || dist(seg.from, seg.to) > dist(loop[best].from, loop[best].to)) ? j : best, 0)
              const first = loop[i]
              const start: P2 = first.arc ? first.from : [(first.from[0] + first.to[0]) / 2, (first.from[1] + first.to[1]) / 2]
              const d: P2 = first.arc
                ? [-(start[1] - first.arc.c[1]) / first.arc.r * (first.arc.ccw ? 1 : -1), (start[0] - first.arc.c[0]) / first.arc.r * (first.arc.ccw ? 1 : -1)]
                : [(first.to[0] - first.from[0]) / dist(first.from, first.to), (first.to[1] - first.from[1]) / dist(first.from, first.to)]
              const off = path.semi.length ? s.allowance : 0.2
              const sg = s.conventional ? -1 : 1
              const entry: P2 = [start[0] - sg * d[1] * off, start[1] + sg * d[0] * off]
              const lead = inside(entry, pocket.loops.map(polygonOf)) ? entry : start
              // Fed all the way down: a sliver may be left beside this point
              moveTo(lead, top)
              line(lead, plunge, level)
              line(start, feed)
              follow([first.arc ? first : { from: start, to: first.to }, ...loop.slice(i + 1), ...loop.slice(0, i), ...(first.arc ? [] : [{ from: first.from, to: start }])], feed)
              line(lead, feed)
            }
          }
          for (const loop of path.finish) paths.push(loop.flatMap(seg => along(seg, 1)))
          if (loops) paths.push(loops.path)
          else for (const row of path.rows) paths.push(row)
        }
      })
    }
    if (hand?.walls && milled.length) notes.push('Contour only: the walls are cut at full width of the cutter with nothing roughed by this operation. Rough the pocket first.')
    if (milled.length) notes.push(hand?.opts?.comp ? 'Cutter compensation (G41 / G42) is used on the finished walls of closed pockets only; roughing, and any wall that has no room for a lead-in, keep the cutter centre on the path. The end mill must be centre cutting.' : 'Pockets are cut with the cutter centre on the path: no G41 offset. The end mill must be centre cutting.')
    if (milled.some(m => m.pocket.open)) notes.push('Steps and open slots run off the edge of the part: keep vices and clamps below the floors and out of the cutter\'s way.')

    /* ── Drilling and tapping ── */
    const tapOf = (h: Hole) => s.taps.find(t => Math.abs(t.holeDia - h.dia) < 0.01)
    const drillDia = (h: Hole) => tapOf(h)?.drillDia ?? h.dia
    const under = (h: Hole, p: Pocket) => inside([h.x, h.y], p.loops.map(polygonOf))
    const cleared = (h: Hole) => [...(hand?.cut.filter(p => p.side === side) ?? []), ...milled.map(m => m.pocket)]
      .some(p => Math.abs(p.floor - h.top) < 0.01 && under(h, p))
    // Under a counterbore no end mill could cut
    const buried = (h: Hole) => round.some(c => counterbore(c.hole) && !milled.some(m => m.pocket === c.pocket) && c.hole.dia > h.dia && Math.hypot(c.hole.x - h.x, c.hole.y - h.y) < 0.02)
    // Is the hole's own face certainly in the open by now? If not, the tool feeds in from over the whole part.
    const open = (h: Hole) => !buried(h) && ((!block && !hand) || h.top > T - 0.01 || cleared(h)
      || (!block && !hand!.above.some(p => p.side === side && p.floor > h.top - 0.01 && under(h, p))))
    const top = T + (face?.stock ?? 0)
    const startOf = (h: Hole) => open(h) ? (h.top > T - 0.01 ? top : h.top) : top
    const ops: Op[] = []
    if (s.spot && (!hand || hand.kind === 'SPOT')) {
      // Not inside a counterbore (the spot drill would hit its rim), and only where the surface is certainly there
      const small = here.filter(h => drillDia(h) <= 16 && open(h) && !holes.some(o => o !== h && o.side === h.side && o.dia > h.dia && Math.hypot(o.x - h.x, o.y - h.y) < 0.02))
      if (hand && small.length < here.length) notes.push(`${here.length - small.length} hole(s) are not spotted: bigger than 16 mm, or their face is not open yet.`)
      if (small.length) ops.push({ kind: 'SPOT', label: 'SPOT DRILL 90 DEG', dia: 16, holes: small.map(h => ({ h, z: h.top - Math.min(8, drillDia(h) / 2 + 0.2) })) })
    }
    for (const dia of [...new Set(here.map(drillDia))].sort((a, b) => a - b)) {
      const group = here.filter(h => drillDia(h) === dia)
      // The drill point is about 0.3 × diameter long; a through hole goes 1 mm past it
      ops.push({
        kind: 'DRILL', label: `DRILL ${round3(dia)}`, dia,
        holes: group.map(h => ({ h, z: h.through ? h.bottom - 0.3 * dia - 1 : h.flat ? h.bottom : h.bottom - 0.3 * dia })),
      })
      if (group.some(h => !h.through && h.flat)) notes.push(`Ø${round3(dia)}: the model has a flat-bottomed hole. The drill stops at that depth and leaves its point; finish it with an end mill if it must be flat.`)
    }
    if (hand?.kind === 'REAM' || hand?.kind === 'BORE') {
      for (const dia of [...new Set(here.map(h => h.dia))].sort((a, b) => a - b)) {
        ops.push({ kind: hand.kind, label: `${hand.kind} ${round3(dia)}`, dia, holes: here.filter(h => h.dia === dia).map(h => ({ h, z: h.through ? h.bottom - 2 : h.bottom })) })
      }
      if (here.some(h => !h.through && h.flat === false)) notes.push('A blind hole with a drill point in the model is finished to its full depth: the reamer or bar must clear the point.')
    }
    if (!hand) {
      // The 90° chamfers and countersinks the model has at the holes' drilled ends, after drilling and before tapping
      const sunk = here.filter(h => h.csink && Math.abs(h.csink.angle - 90) <= 1 && h.csink.dia > h.dia + 0.01)
      const reachable = sunk.filter(open)
      if (reachable.length < sunk.length) notes.push(`${sunk.length - reachable.length} countersink(s) are not cut: their face is not open yet in this program.`)
      if (reachable.length) {
        const big = Math.max(...reachable.map(h => h.csink!.dia))
        ops.push({ kind: 'CSINK', label: 'COUNTERSINK 90 DEG', dia: big, holes: reachable.map(h => ({ h, z: round3(h.top - (h.csink!.dia - h.dia) / 2) })) })
        notes.push(`Countersinks: a 90° countersink bigger than Ø${round3(big)}, to the depth of each one's diameter in the model.`)
      }
    }
    if (hand?.kind === 'CSINK') {
      const cs = hand.csDia ?? 0
      const fits = here.filter(h => cs > h.dia + 0.01)
      if (fits.length < here.length) notes.push(`${here.length - fits.length} hole(s) are not countersunk: the countersink Ø${cs} is not bigger than the hole.`)
      if (fits.length) ops.push({ kind: 'CSINK', label: `COUNTERSINK ${round3(cs)}`, dia: cs, holes: fits.map(h => ({ h, z: round3(h.top - (cs - h.dia) / 2) })) })
    }
    for (const tap of s.taps) {
      const group = here.filter(h => Math.abs(tap.holeDia - h.dia) < 0.01)
      if (!group.length) continue
      ops.push({
        kind: 'TAP', label: `TAP ${tap.name}`, dia: tap.drillDia, pitch: tap.pitch,
        holes: group.map(h => ({ h, z: h.through ? h.bottom - 3 * tap.pitch : h.bottom + 1.5 * tap.pitch })),
      })
      if (group.some(h => !h.through)) notes.push(`${tap.name}: blind hole — the tap stops ${round3(1.5 * tap.pitch)} mm above the bottom. Check the thread depth on the drawing.`)
    }

    for (const op of hand ? ops.filter(o => o.kind === hand.kind) : ops) {
      const t = hand?.toolNo ?? tools.length + 1
      tools.push(`T${t} ${op.label}`)
      const speed = op.kind === 'TAP' ? s.tapSpeed : s.drillSpeed
      const rpm = hand?.rpm ?? Math.round(Math.min(op.kind === 'TAP' ? 1500 : 3000, 1000 * speed / (Math.PI * (op.kind === 'SPOT' ? 10 : op.dia))))
      // A tap feeds exactly one pitch per turn
      const feed = op.kind === 'TAP' ? Math.round(rpm * op.pitch! * 1000) / 1000 : hand?.feed ?? Math.round(rpm * Math.min(0.2, Math.max(0.05, 0.02 * op.dia)))
      const first = op.holes[0].h
      code.push(note(`T${t} = ${op.label}`), fanuc ? `T${t} M06` : `T${t} M6`)
      if (fanuc) {
        code.push(`G${s.workOffset ?? 54} G00 X${num(first.x)} Y${num(first.y)}`)
        if (op.kind !== 'TAP') code.push(`S${rpm} M03`)
        code.push(`G43 Z${num(s.safeZ)} H${t} M08`)
      } else {
        code.push(`S${rpm} M3`, `G${s.workOffset ?? 54} G0 X${num(first.x)} Y${num(first.y)}`, `Z${num(s.safeZ)} D1 M8`, `F${num(feed).replace(/\.$/, '')}`)
      }
      minutes += 0.2
      for (const { h, z: depthZ } of op.holes) {
        const from = startOf(h)
        const depth = from + R_PLANE - depthZ
        const peck = op.kind === 'DRILL' && (hand?.peck ? depth > hand.peck : depth > 3 * op.dia)
        minutes += 0.04 + depth / feed * (op.kind === 'TAP' ? 2 : peck ? 1.3 : 1)
        if (fanuc) {
          const at = `X${num(h.x)} Y${num(h.y)} Z${num(depthZ)}`, ms = Math.round((hand?.dwell ?? 0) * 1000)
          if (op.kind === 'TAP') code.push(`M29 S${rpm}`, `G98 ${hand?.leftHand ? 'G74' : 'G84'} ${at} R${num(from + R_PLANE + 1)} F${num(feed)}`)
          else if (op.kind === 'REAM') code.push(`G98 G85 ${at} R${num(from + R_PLANE)} F${feed}`)
          else if (op.kind === 'BORE') code.push(`G98 G76 ${at} R${num(from + R_PLANE)} Q${num(hand?.shift ?? 0.5)} P${ms} F${feed}`)
          else if (op.kind === 'CSINK') code.push(`G98 G82 ${at} R${num(from + R_PLANE)} P${ms} F${feed}`)
          else code.push(`G98 ${peck ? 'G83' : 'G81'} X${num(h.x)} Y${num(h.y)} Z${num(depthZ)} R${num(from + R_PLANE)}${peck ? ` Q${num(hand?.peck ?? op.dia)}` : ''} F${feed}`)
        } else {
          code.push(`G0 X${num(h.x)} Y${num(h.y)}`)
          if (op.kind === 'REAM') code.push(`CYCLE85(${num(s.safeZ)},${num(from)},2,${num(depthZ)},,${num(hand?.dwell ?? 0)},${feed},${feed})`)
          else if (op.kind === 'CSINK') code.push(`CYCLE82(${num(s.safeZ)},${num(from)},2,${num(depthZ)},,${num(hand?.dwell ?? 0)})`)
          else if (op.kind === 'TAP') code.push(`CYCLE84(${num(s.safeZ)},${num(from)},3,${num(depthZ)},,0,3,,${num(op.pitch!)},0,${rpm},${rpm})`)
          else if (peck) code.push(`CYCLE83(${num(s.safeZ)},${num(from)},2,${num(depthZ)},,,${num(hand?.peck ? 1.5 * hand.peck : 1.5 * op.dia)},${num(hand?.peck ? 0.25 * hand.peck : 0.25 * op.dia)},0,0,1,1)`)
          else code.push(`CYCLE81(${num(s.safeZ)},${num(from)},2,${num(depthZ)})`)
        }
      }
      if (fanuc) code.push('G80', `G00 Z${num(s.safeZ)} M09`, 'M05', 'G91 G28 Z0.', 'G90', 'M01')
      else code.push(`G0 Z${num(s.safeZ)} M9`, 'M5', 'M1')
    }
    code.push('M30', ...(fanuc ? ['%'] : []))

    return [{
      side, code: code.join('\n'), minutes: round3(Math.round(minutes * 100) / 100), holes: here.length, tools, notes,
      outlines: milled.flatMap(m => m.pocket.loops.map(polygonOf)), paths, milled: milled.map(m => m.pocket),
    }]
  })
}
