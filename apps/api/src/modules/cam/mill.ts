// Holes → VMC spot drilling, drilling and tapping programs (Fanuc or Siemens). One program per side the holes are
// drilled from; X0 Y0 is the part's axis and Z0 the outermost face on that side.
import type { Hole } from './features'
import { round3 } from './features'

export interface Tap { holeDia: number; name: string; pitch: number; drillDia: number }
export interface MillSettings {
  dialect: 'FANUC' | 'SIEMENS'
  programNo: number
  spot: boolean
  drillSpeed: number
  tapSpeed: number
  safeZ: number
  taps: Tap[]
}

export interface DrillProgram {
  side: 'A' | 'B'
  code: string
  minutes: number
  holes: number
  tools: string[]
  notes: string[]
}

const num = (n: number) => {
  const s = (Math.round(n * 1000) / 1000).toFixed(3).replace(/0+$/, '')
  return s === '-0.' ? '0.' : s
}

interface Op { kind: 'SPOT' | 'DRILL' | 'TAP'; label: string; dia: number; pitch?: number; holes: { h: Hole; z: number }[] }

export function drillPrograms(holes: Hole[], s: MillSettings, name: string): DrillProgram[] {
  const clean = name.replace(/[^A-Za-z0-9 ._-]/g, ' ').slice(0, 40).toUpperCase()
  return (['A', 'B'] as const).flatMap((side, sideIndex) => {
    const here = holes.filter(h => h.side === side && !h.note)
    if (!here.length) return []
    const notes: string[] = holes.filter(h => h.side === side && h.note).map(h => `Ø${h.dia} at X${h.x} Y${h.y}: ${h.note}`)
    if (side === 'B') notes.push('Side B: the part is turned over about its X axis.')
    const tapOf = (h: Hole) => s.taps.find(t => Math.abs(t.holeDia - h.dia) < 0.01)
    const drillDia = (h: Hole) => tapOf(h)?.drillDia ?? h.dia

    const ops: Op[] = []
    if (s.spot) {
      // Not inside a counterbore: the spot drill is wider than the counterbore and would hit its rim
      const small = here.filter(h => drillDia(h) <= 16 && !holes.some(o => o !== h && o.side === h.side && o.dia > h.dia && Math.hypot(o.x - h.x, o.y - h.y) < 0.02))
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
    for (const tap of s.taps) {
      const group = here.filter(h => Math.abs(tap.holeDia - h.dia) < 0.01)
      if (!group.length) continue
      ops.push({
        kind: 'TAP', label: `TAP ${tap.name}`, dia: tap.drillDia, pitch: tap.pitch,
        holes: group.map(h => ({ h, z: h.through ? h.bottom - 3 * tap.pitch : h.bottom + 1.5 * tap.pitch })),
      })
      if (group.some(h => !h.through)) notes.push(`${tap.name}: blind hole — the tap stops ${round3(1.5 * tap.pitch)} mm above the bottom. Check the thread depth on the drawing.`)
    }

    const fanuc = s.dialect === 'FANUC'
    const note = (text: string) => fanuc ? `(${text.replace(/[()]/g, ' ')})` : `; ${text}`
    const programNo = s.programNo + sideIndex
    const code: string[] = fanuc ? ['%', `O${String(programNo).padStart(4, '0')} (${clean} - SIDE ${side} DRILLING)`] : [`; ${clean} - SIDE ${side} DRILLING`]
    code.push(note(`X0 Y0 = PART AXIS, Z0 = OUTER FACE OF SIDE ${side}`), fanuc ? 'G21 G17 G40 G49 G80 G90 G94' : 'G71 G17 G40 G90 G94')
    let minutes = 0

    ops.forEach((op, i) => {
      const t = i + 1
      const speed = op.kind === 'TAP' ? s.tapSpeed : s.drillSpeed
      const rpm = Math.round(Math.min(op.kind === 'TAP' ? 1500 : 3000, 1000 * speed / (Math.PI * (op.kind === 'SPOT' ? 10 : op.dia))))
      // A tap feeds exactly one pitch per turn
      const feed = op.kind === 'TAP' ? Math.round(rpm * op.pitch! * 1000) / 1000 : Math.round(rpm * Math.min(0.2, Math.max(0.05, 0.02 * op.dia)))
      const first = op.holes[0].h
      code.push(note(`T${t} = ${op.label}`), fanuc ? `T${t} M06` : `T${t} M6`)
      if (fanuc) {
        code.push(`G54 G00 X${num(first.x)} Y${num(first.y)}`)
        if (op.kind !== 'TAP') code.push(`S${rpm} M03`)
        code.push(`G43 Z${num(s.safeZ)} H${t} M08`)
      } else {
        code.push(`S${rpm} M3`, `G54 G0 X${num(first.x)} Y${num(first.y)}`, `Z${num(s.safeZ)} D1 M8`, `F${num(feed).replace(/\.$/, '')}`)
      }
      minutes += 0.2
      for (const { h, z } of op.holes) {
        const r = h.top + 2
        const depth = r - z
        const peck = op.kind === 'DRILL' && depth > 3 * op.dia
        minutes += 0.04 + depth / feed * (op.kind === 'TAP' ? 2 : peck ? 1.3 : 1)
        if (fanuc) {
          if (op.kind === 'TAP') code.push(`M29 S${rpm}`, `G98 G84 X${num(h.x)} Y${num(h.y)} Z${num(z)} R${num(h.top + 3)} F${num(feed)}`)
          else code.push(`G98 ${peck ? 'G83' : 'G81'} X${num(h.x)} Y${num(h.y)} Z${num(z)} R${num(r)}${peck ? ` Q${num(op.dia)}` : ''} F${feed}`)
        } else {
          code.push(`G0 X${num(h.x)} Y${num(h.y)}`)
          if (op.kind === 'TAP') code.push(`CYCLE84(${num(s.safeZ)},${num(h.top)},3,${num(z)},,0,3,,${num(op.pitch!)},0,${rpm},${rpm})`)
          else if (peck) code.push(`CYCLE83(${num(s.safeZ)},${num(h.top)},2,${num(z)},,,${num(1.5 * op.dia)},${num(0.25 * op.dia)},0,0,1,1)`)
          else code.push(`CYCLE81(${num(s.safeZ)},${num(h.top)},2,${num(z)})`)
        }
      }
      if (fanuc) code.push('G80', `G00 Z${num(s.safeZ)} M09`, 'M05', 'G91 G28 Z0.', 'G90', 'M01')
      else code.push(`G0 Z${num(s.safeZ)} M9`, 'M5', 'M1')
    })
    code.push('M30', ...(fanuc ? ['%'] : []))

    return [{ side, code: code.join('\n'), minutes: round3(Math.round(minutes * 100) / 100), holes: here.length, tools: ops.map((o, i) => `T${i + 1} ${o.label}`), notes }]
  })
}
