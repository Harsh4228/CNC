// Radial holes on a turned part, drilled with a rotary (A) axis: the part lies along X, A turns the hole to point
// up. X0 is the finished face of end A (X negative towards end B), Z0 the part's axis, A0 the angle set in the
// settings. Nothing here is proven on a machine: check the A direction on the first part.
import type { Hole } from './features'
import { round3 } from './features'
import type { DrillProgram, MillSettings } from './mill'

const num = (n: number) => {
  const s = (Math.round(n * 1000) / 1000 || 0).toFixed(3).replace(/0+$/, '')
  return s === '-0.' ? '0.' : s
}

/** The A angle for a hole whose direction round the part is `angle` (degrees, as seen from end A) */
export const aAngle = (angle: number, s: MillSettings) => {
  const a = ((s.rotary.reverse ? -angle : angle) + s.rotary.offset) % 360
  return round3(a < 0 ? a + 360 : a)
}

interface Job { kind: 'SPOT' | 'DRILL' | 'TAP'; label: string; dia: number; pitch?: number; holes: { h: Hole; z: number }[] }

export function rotaryProgram(all: Hole[], s: MillSettings, name: string, maxRadius: number, programNo: number): DrillProgram | null {
  const here = all.filter(h => h.side === 'R' && !h.note && h.angle !== null)
  const skipped = all.filter(h => h.side === 'R' && (h.note || h.angle === null))
  if (!here.length) return null
  const fanuc = s.dialect === 'FANUC'
  const note = (t: string) => fanuc ? `(${t.replace(/[()]/g, ' ')})` : `; ${t}`
  const clean = name.replace(/[^A-Za-z0-9 ._-]/g, ' ').slice(0, 40).toUpperCase()
  // Clear of the part's biggest radius while it turns
  const safe = round3(maxRadius + 20)
  const notes = [
    `4th axis: X0 is the finished face of end A, Z0 the part's axis, A0 = ${s.rotary.offset}° from end A's X direction${s.rotary.reverse ? ' (turning the other way)' : ''}. Check the A direction and the tool's reach before running.`,
    ...skipped.map(h => `Ø${h.dia} at X${h.x}: ${h.note ?? 'no angle'}`),
  ]
  const tapOf = (h: Hole) => s.taps.find(t => Math.abs(t.holeDia - h.dia) < 0.01)
  const drillDia = (h: Hole) => tapOf(h)?.drillDia ?? h.dia
  const jobs: Job[] = []
  if (s.spot) {
    const small = here.filter(h => drillDia(h) <= 16)
    if (small.length) jobs.push({ kind: 'SPOT', label: 'SPOT DRILL 90 DEG', dia: 16, holes: small.map(h => ({ h, z: h.y - Math.min(8, drillDia(h) / 2 + 0.2) })) })
  }
  for (const dia of [...new Set(here.map(drillDia))].sort((a, b) => a - b)) {
    jobs.push({
      kind: 'DRILL', label: `DRILL ${round3(dia)}`, dia,
      // The drill point is about 0.3 × diameter long; a hole that breaks through goes 1 mm past it
      holes: here.filter(h => drillDia(h) === dia).map(h => ({ h, z: h.through ? h.y + h.bottom - 0.3 * dia - 1 : h.y + h.bottom - (h.flat ? 0 : 0.3 * dia) })),
    })
  }
  for (const tap of s.taps) {
    const group = here.filter(h => Math.abs(tap.holeDia - h.dia) < 0.01)
    if (group.length) jobs.push({ kind: 'TAP', label: `TAP ${tap.name}`, dia: tap.drillDia, pitch: tap.pitch, holes: group.map(h => ({ h, z: h.through ? h.y + h.bottom - 3 * tap.pitch : h.y + h.bottom + 1.5 * tap.pitch })) })
  }

  const code: string[] = fanuc ? ['%', `O${String(programNo).padStart(4, '0')} (${clean} - 4TH AXIS HOLES)`] : [`; ${clean} - 4TH AXIS HOLES`]
  code.push(note('X0 = FACE OF END A, Z0 = PART AXIS, A = TURN TO THE HOLE'), fanuc ? 'G21 G17 G40 G49 G80 G90 G94' : 'G71 G17 G40 G90 G94')
  const tools: string[] = []
  let minutes = 0
  for (const job of jobs) {
    const t = tools.push(`T${tools.length + 1} ${job.label}`)
    const speed = job.kind === 'TAP' ? s.tapSpeed : s.drillSpeed
    const rpm = Math.round(Math.min(job.kind === 'TAP' ? 1500 : 3000, 1000 * speed / (Math.PI * (job.kind === 'SPOT' ? 10 : job.dia))))
    const feed = job.kind === 'TAP' ? Math.round(rpm * job.pitch! * 1000) / 1000 : Math.round(rpm * Math.min(0.2, Math.max(0.05, 0.02 * job.dia)))
    code.push(note(`T${t} = ${job.label}`), fanuc ? `T${t} M06` : `T${t} M6`)
    code.push(fanuc ? `G54 G00 Z${num(safe)}` : `G54 G0 Z${num(safe)}`, fanuc ? `S${rpm} M03` : `S${rpm} M3`)
    if (fanuc) code.push(`G43 H${t} M08`)
    else code.push('D1 M8', `F${num(feed).replace(/\.$/, '')}`)
    minutes += 0.2
    for (const { h, z } of job.holes) {
      const a = aAngle(h.angle!, s)
      const depth = h.y + 2 - z
      const peck = job.kind === 'DRILL' && depth > 3 * job.dia
      minutes += 0.1 + depth / feed * (job.kind === 'TAP' ? 2 : peck ? 1.3 : 1)
      code.push(`${fanuc ? 'G00' : 'G0'} Z${num(safe)}`, `${fanuc ? 'G00' : 'G0'} A${num(a)}`, `${fanuc ? 'G00' : 'G0'} X${num(h.x)} Y0.`)
      if (fanuc) {
        if (job.kind === 'TAP') code.push(`M29 S${rpm}`, `G98 G84 X${num(h.x)} Y0. Z${num(z)} R${num(h.y + 3)} F${num(feed)}`)
        else code.push(`G98 ${peck ? 'G83' : 'G81'} X${num(h.x)} Y0. Z${num(z)} R${num(h.y + 2)}${peck ? ` Q${num(job.dia)}` : ''} F${feed}`, 'G80')
        if (job.kind === 'TAP') code.push('G80')
      } else if (job.kind === 'TAP') code.push(`CYCLE84(${num(safe)},${num(h.y)},3,${num(z)},,0,3,,${num(job.pitch!)},0,${rpm},${rpm})`)
      else if (peck) code.push(`CYCLE83(${num(safe)},${num(h.y)},2,${num(z)},,,${num(1.5 * job.dia)},${num(0.25 * job.dia)},0,0,1,1)`)
      else code.push(`CYCLE81(${num(safe)},${num(h.y)},2,${num(z)})`)
    }
    code.push(`${fanuc ? 'G00' : 'G0'} Z${num(safe)}${fanuc ? ' M09' : ' M9'}`, fanuc ? 'M05' : 'M5', ...(fanuc ? ['G91 G28 Z0.', 'G90', 'M01'] : ['M1']))
  }
  code.push(`${fanuc ? 'G00' : 'G0'} A0.`, 'M30', ...(fanuc ? ['%'] : []))
  return { side: 'R', code: code.join('\n'), minutes: round3(Math.round(minutes * 100) / 100), holes: here.length, tools, notes, outlines: [], paths: [], milled: [] }
}
