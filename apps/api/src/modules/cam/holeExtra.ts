// Two more by-hand hole operations (VMC): back boring (Fanuc G87) and gun drilling (a deep-hole peck cycle with its
// own limits). Both work on part data already moved to the work zero (zero.ts) and return the lines of their tool
// block like the other extra operations (extra.ts). Neither is proven on a machine.
//
// Rules: back boring is written for Fanuc only (G87 means something else on a Haas, depends on a parameter on a
// Mitsubishi and is not written for Heidenhain / Siemens); a hole that cannot be done safely is refused in words.
import { round3 } from './features'
import { R_PLANE, num } from './mill'
import { Block, type ExtraCtx, type ExtraSide, fail, mouthOpen, peckLevels, pickedHoles, rpmFor, sidesOf } from './extra'
import { GUN_DRILL_DEFAULT, type SideMill, forSide as forSideSafe } from './sideSetup'
import type { MillDialect } from './dialects'
import { wrapSetupProblem } from './wrap'

/** What the person's chosen control cannot do for these operations (the code is made from Fanuc text, then translated) */
export function dialectRefusal(kind: string, dialect: MillDialect | undefined): string | null {
  if (kind === 'WRAP_TEXT' || kind === 'WRAP_PATH') return wrapSetupProblem(dialect, 'AB', 'A')
  if (kind !== 'BACK_BORE') return null
  if (dialect === 'HAAS') return 'back boring is not written for Haas: its G87 is a different cycle (bore in and manual retract), and its back-bore cycle is G77. Choose Fanuc, or write this operation by hand.'
  if (dialect === 'MITSUBISHI') return 'back boring is not written for Mitsubishi: the shift word of G87 depends on a parameter of the machine. Choose Fanuc, or write this operation by hand.'
  if (dialect === 'HEIDENHAIN_ISO') return 'back boring is not written for Heidenhain ISO. Choose Fanuc, or write this operation by hand.'
  if (dialect === 'SIEMENS') return 'back boring is made for Fanuc only: no Siemens back-boring cycle is confirmed here. Choose Fanuc, or write this operation by hand.'
  return null
}

/**
 * Back boring: the bar goes down through the smaller hole (`preDia`) with the cutter turned away by the shift Q, the
 * control shifts back, starts the spindle at R below the part and cuts upward to Z. For the cutter to clear the small
 * hole, and the bar to fit through it with the shift:
 *   Q >= (D - preDia) / 2 + 0.2          (the cutter, turned away, is inside the small hole)
 *   bar / 2 + Q <= preDia / 2 - 0.2      (the bar, shifted, is inside the small hole)
 */
export function backBoreLimits(dia: number, preDia: number, bar: number, shift: number): string | null {
  if (preDia >= dia - 0.1) return `the hole already there (Ø${preDia}) is not smaller than the bore (Ø${dia}), so there is nothing to back bore.`
  const need = round3((dia - preDia) / 2 + 0.2)
  if (shift < need - 1e-9) return `a shift of ${shift} mm is too small: the cutter must be turned away by at least ${need} mm to pass through the Ø${preDia} hole.`
  const room = round3(preDia / 2 - 0.2 - bar / 2)
  if (shift > room + 1e-9) return `the bar (Ø${bar}) with a shift of ${shift} mm does not fit through the Ø${preDia} hole (room for ${Math.max(0, room)} mm of shift). Use a thinner bar or a bigger hole to start from.`
  return null
}

export function backBore(c: ExtraCtx): ExtraSide[] {
  const { op, at, base: s } = c
  if (s.dialect !== 'FANUC') fail(at, dialectRefusal('BACK_BORE', 'SIEMENS')!)
  const holes = pickedHoles(c)
  if (new Set(holes.map(h => h.hole.dia)).size > 1) fail(at, 'one tool makes one size. Make one operation for each hole size.')
  const dia = holes[0].hole.dia
  if (!op.toolDia) fail(at, 'give the diameter of the boring bar.')
  if (!op.preDia) fail(at, 'give the diameter of the hole already there (drilled first). The bar must pass through it.')
  const bar = op.toolDia!, pre = op.preDia!
  const shift = op.shift ?? Math.ceil(((dia - pre) / 2 + 0.5) * 10) / 10
  const why = backBoreLimits(dia, pre, bar, shift)
  if (why) fail(at, why)
  const clear = op.retract ?? 5
  const rpm = rpmFor(c, dia, s.drillSpeed, 2500)
  const feed = op.feed ?? Math.round(rpm * 0.05)
  const ms = Math.round((op.dwell ?? 0) * 1000)
  const out: ExtraSide[] = []
  for (const side of sidesOf(holes.map(h => h.hole))) {
    const b = new Block(forSideSafe(s, side), c.tops[side])
    const mine = holes.filter(h => h.hole.side === side)
    for (const { id, hole: h } of mine) {
      if (h.note) fail(at, `${id}: ${h.note}.`)
      if (!h.through) fail(at, `${id} is a blind hole: a back-boring bar comes in from the side where the hole is already open, and a blind hole has none. Choose a through hole.`)
      if (!mouthOpen(c, h, side)) fail(at, `${id}: its face is not open yet. Mill what covers it first.`)
    }
    b.tool(op.toolNo, `BACK BORE ${round3(dia)}`, rpm, () => {
      for (const { hole: h } of mine) {
        const r = round3(h.bottom - clear)
        const depth = round3(h.top - r)
        b.minutes += 0.04 + depth / feed + 2 * depth / 5000
        // G87: the bar shifts, rapids down through the small hole to R (below the part), shifts back, starts and cuts up to Z
        b.lines.push(`G98 G87 X${num(h.x)} Y${num(h.y)} Z${num(h.top)} R${num(r)} Q${num(shift)} P${ms} F${num(feed).replace(/\.$/, '')}`)
        b.paths.push([[h.x, h.y]])
      }
      b.lines.push('G80')
    })
    b.notes.push(`Back bore Ø${round3(dia)} through a Ø${round3(pre)} hole: bar Ø${round3(bar)}, shift ${num(shift)} mm, starting ${num(clear)} mm below the hole. The cutter must be set to Ø${round3(dia)} and the spindle orientation (M19) set so it points the way the control shifts.`)
    b.notes.push('The shift direction (X+, X-, Y+ or Y-) comes from a parameter of the control: check it, and the bar clearance, on the machine graphics before the first cut.')
    b.notes.push(`The bar goes ${num(clear)} mm below the lowest face of the hole: the part must stand on parallels or an open fixture with that much room under it, and the bar must reach it.`)
    out.push(b.result(side))
  }
  return out
}

/**
 * Gun drilling: a single-flute, coolant-through drill for deep small holes. Written as a peck variant: long pecks
 * (default 3 diameters, never under 1 diameter) with full retract (G83), because a gun drill needs its coolant and chips
 * cleared now and then, not every few tenths. Limits are the shop's (settings `gunDrill`); the defaults are not published figures.
 */
export function gunDrill(c: ExtraCtx): ExtraSide[] {
  const { op, at, base: s } = c
  const holes = pickedHoles(c)
  if (new Set(holes.map(h => h.hole.dia)).size > 1) fail(at, 'one tool makes one size. Make one operation for each hole size.')
  const dia = holes[0].hole.dia
  if (op.toolDia && Math.abs(op.toolDia - dia) > 0.01) fail(at, `the gun drill (Ø${op.toolDia}) is not the size of the hole (Ø${dia}).`)
  const lim = (s as SideMill).gunDrill ?? GUN_DRILL_DEFAULT
  if (dia < lim.minDia || dia > lim.maxDia) fail(at, `Ø${round3(dia)} is outside the sizes set for gun drills (Ø${lim.minDia} to Ø${lim.maxDia}). Use a twist drill, deep-hole drilling, or change the limits in the settings.`)
  const q = op.peck ?? round3(3 * dia)
  if (q < dia - 1e-9) fail(at, `a peck of ${q} mm is less than one diameter (Ø${round3(dia)}). A gun drill needs long pecks; use deep-hole drilling for short pecks.`)
  const retract = op.retract ?? 1
  const rpm = rpmFor(c, dia, s.drillSpeed, 6000)
  const feed = op.feed ?? Math.max(1, Math.round(rpm * Math.min(0.05, Math.max(0.005, 0.006 * dia))))
  const out: ExtraSide[] = []
  for (const side of sidesOf(holes.map(h => h.hole))) {
    const b = new Block(forSideSafe(s, side), c.tops[side])
    const T = c.tops[side]
    const mine = holes.filter(h => h.hole.side === side)
    for (const { id, hole: h } of mine) {
      if (h.note) fail(at, `${id}: ${h.note}.`)
      const ratio = (h.top - h.bottom) / h.dia
      if (ratio > lim.maxRatio + 1e-9) fail(at, `${id} is ${round3(ratio)} diameters deep: more than the ${lim.maxRatio} set for gun drills. Change the limit in the settings, or drill from both sides.`)
      if (h.flat) fail(at, `${id} has a flat bottom, but a gun drill leaves a point. Drill it, then finish the bottom with an end mill or a flat drill.`)
      if (!mouthOpen(c, h, side)) fail(at, `${id}: its face is not open yet. Mill what covers it first.`)
    }
    b.tool(op.toolNo, `GUN DRILL ${round3(dia)}`, rpm, () => {
      for (const { hole: h } of mine) {
        const from = h.top > T - 0.01 ? T : h.top
        const z = h.through ? h.bottom - 0.3 * dia - 1 : h.bottom - 0.3 * dia
        const depth = from + R_PLANE - z
        b.minutes += 0.04 + depth / feed * 1.2
        if (b.fanuc) {
          b.lines.push(`G98 G83 X${num(h.x)} Y${num(h.y)} Z${num(z)} R${num(from + R_PLANE)} Q${num(q)} F${feed}`)
        } else {
          b.rapidXY([h.x, h.y]); b.rapidZ(from + R_PLANE)
          let prev = from
          for (const [i, pz] of peckLevels(from, z, q).entries()) {
            if (i > 0) { b.rapidZ(from + R_PLANE); b.rapidZ(round3(prev + retract)) } else b.rapidZ(from + 1)
            b.lines.push(`G01 Z${num(pz)} F${feed}`)
            b.z = pz; prev = pz
          }
          b.rapidZ(from + R_PLANE)
        }
        b.paths.push([[h.x, h.y]])
      }
      if (b.fanuc) b.lines.push('G80')
    })
    b.notes.push(`Gun drill Ø${round3(dia)}: peck ${num(q)} mm with full retract, up to ${round3(Math.max(...mine.map(h => (h.hole.top - h.hole.bottom) / h.hole.dia)))} diameters deep.`)
    b.notes.push('A gun drill needs high-pressure coolant through the spindle (switch it on in your own M-code; this code writes only M08), and a pilot hole or guide bush for the first 1 to 3 diameters. Check both before the first hole.')
    out.push(b.result(side))
  }
  return out
}
