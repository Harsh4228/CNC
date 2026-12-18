// A machine's kinematic chain as the SHOP TYPED it, and the gate in front of any simultaneous multi-axis machine program.
// Nothing here is known about a real machine: every number (axis order, directions, pivots, limits, boxes) comes from the user.
// The maths and the simulation are in the web app (lib/kinematics.ts, lib/machineSim.ts); this file keeps only what the server
// must decide: what is stored, and whether a program may leave as a machine program.
//
// The gate (`releaseBlockers`): a multi-axis program is only released when ALL of these hold, each in plain words otherwise:
//   1. the kinematics are typed, 2. the person confirmed them (the server records who and when),
//   3. the control's own tool-centre-point words (on and off) are typed, 4. the place in the manual they came from is typed.
// We never write G43.4, TRAORI, M128 or any other TCP / RTCP word ourselves: syntax differs between controls and builders.
import { z } from 'zod'

export const KIN_TYPES = ['TABLE_TABLE', 'HEAD_TABLE', 'HEAD_HEAD'] as const
export type KinType = (typeof KIN_TYPES)[number]

const n = (min: number, max: number) => z.coerce.number().min(min).max(max)
const pt3 = z.object({ x: n(-100000, 100000), y: n(-100000, 100000), z: n(-100000, 100000) })
const range = z.tuple([n(-100000, 100000), n(-100000, 100000)]).refine(([a, b]) => a < b, 'The lowest value must be below the highest')
// Control words are program text: printable ASCII only, short, so no hidden control characters can ride into a program
const word = (max: number) => z.string().trim().max(max).regex(/^[\x20-\x7E]*$/, 'Use plain keyboard characters only')
const lines = z.string().max(300).regex(/^[\x20-\x7E\n]*$/, 'Use plain keyboard characters only').refine(v => v.split('\n').length <= 4 && v.split('\n').every(l => l.length <= 100), 'At most 4 lines of 100 characters')

const baseShape = {
  type: z.enum(KIN_TYPES),
  /** A tilts about X, B tilts about Y; the turning axis is always C about Z */
  tiltAxis: z.enum(['A', 'B']),
  tiltSign: z.union([z.literal(1), z.literal(-1)]),
  tiltOffset: n(-360, 360),
  tiltMin: n(-360, 360), tiltMax: n(-360, 360),
  turnSign: z.union([z.literal(1), z.literal(-1)]),
  turnOffset: n(-360, 360),
  turnMin: n(-100000, 100000), turnMax: n(-100000, 100000),
  /** A point on the tilt axis, machine position (table-table machines) */
  tiltPivot: pt3,
  /** Where the C axis stands, machine X and Y (table machines) */
  turnPivot: z.object({ x: n(-100000, 100000), y: n(-100000, 100000) }),
  /** Machine position of the program's work zero with every rotary axis at 0 */
  workZero: pt3,
  /** Head machines: from the head's tilt pivot to the tool tip, in mm (it changes with every tool) */
  pivotToTip: n(0, 5000),
  limits: z.object({ x: range, y: range, z: range }),
  /** Boxes typed by the user; the simulator uses them as simple boxes, not as the machine's real shape */
  table: z.object({ sizeX: n(1, 20000), sizeY: n(1, 20000), thickness: n(1, 5000), topZ: n(-100000, 100000) }).nullable(),
  head: z.object({ sizeX: n(1, 5000), sizeY: n(1, 5000), height: n(1, 5000) }).nullable(),
  /** The control's own tool-centre-point words, copied from the machine's manual. Never filled by us. */
  tcp: z.object({ name: word(60), on: lines, off: lines, manualRef: word(200) }).nullable(),
}
const orderOk = <T extends z.ZodTypeAny>(o: T) => o
  .refine((k: { tiltMin: number; tiltMax: number }) => k.tiltMin < k.tiltMax, { message: 'Tilt: the lowest angle must be below the highest', path: ['tiltMin'] })
  .refine((k: { turnMin: number; turnMax: number }) => k.turnMin < k.turnMax, { message: 'Turn: the lowest angle must be below the highest', path: ['turnMin'] })
export const kinematicsSchema = orderOk(z.object(baseShape))

export type Kinematics = z.infer<z.ZodObject<typeof baseShape>>
/** What is stored: the typed numbers plus who confirmed them (set by the server only) */
export type StoredKinematics = Kinematics & { confirmedAt?: string; confirmedBy?: string }

/** Body field: the kinematics plus the person's confirmation tick. The server turns the tick into confirmedAt / confirmedBy. */
export const kinematicsBodySchema = orderOk(z.object({ ...baseShape, confirm: z.boolean().optional() })).nullable()

/** Stored kinematics for a save: confirmation recorded by the server; changed numbers drop an old confirmation */
export function prepareKinematics(body: (Kinematics & { confirm?: boolean }) | null, before: StoredKinematics | null, userId: string, now = new Date()): StoredKinematics | null {
  if (body === null) return null
  const { confirm, ...k } = body
  if (!confirm) return k
  const same = before?.confirmedAt && JSON.stringify(strip(before)) === JSON.stringify(k)
  return same ? { ...k, confirmedAt: before!.confirmedAt, confirmedBy: before!.confirmedBy } : { ...k, confirmedAt: now.toISOString(), confirmedBy: userId }
}
const strip = (s: StoredKinematics): Kinematics => { const { confirmedAt: _a, confirmedBy: _b, ...k } = s; return k }

/** Plain-words reasons a multi-axis program may NOT be released as a machine program (empty = it may) */
export function releaseBlockers(k: StoredKinematics | null | undefined): string[] {
  if (!k) return ['This machine has no kinematics typed. Type the axis layout, pivots and limits of the machine first (Code step, Machine simulation).']
  const out: string[] = []
  if (!k.confirmedAt) out.push('The kinematics are not confirmed. Check every number against the real machine, then tick the confirmation and save.')
  if (!k.tcp) out.push("The control's tool-centre-point word is not typed. Copy the on and off lines from your machine's manual; we never guess G43.4, TRAORI, M128 or any other word.")
  else {
    if (!k.tcp.on.trim()) out.push('The tool-centre-point ON line is empty. Copy it from the machine manual.')
    if (!k.tcp.off.trim()) out.push('The tool-centre-point OFF line is empty. Copy it from the machine manual.')
    if (!k.tcp.manualRef.trim()) out.push('Say where in the machine manual the tool-centre-point word is (manual name and page). Without it the word is not accepted.')
  }
  return out
}

export interface ReleasePoint { x: number; y: number; z: number; a: number; c: number; rapid?: boolean }
const f3 = (v: number) => { const t = String(Math.round(v * 1000) / 1000); return t === '-0' ? '0' : t }
const num = (v: number) => { const t = f3(v); return t.includes('.') ? t : `${t}.` }

/** The released program text, or the reasons it is refused. The rotary angles are checked against the typed limits again here. */
export function buildReleased(k: StoredKinematics | null | undefined, input: { label: string; feed: number; points: ReleasePoint[] }): { program: string } | { blocked: string[] } {
  const blocked = releaseBlockers(k)
  if (blocked.length || !k || !k.tcp) return { blocked }
  const bad: string[] = []
  input.points.forEach((p, i) => {
    if (p.a < k.tiltMin - 1e-6 || p.a > k.tiltMax + 1e-6) bad.push(`Point ${i + 1}: ${k.tiltAxis} ${f3(p.a)} is outside the tilt limits ${k.tiltMin} to ${k.tiltMax}.`)
    if (p.c < k.turnMin - 1e-6 || p.c > k.turnMax + 1e-6) bad.push(`Point ${i + 1}: C ${f3(p.c)} is outside the turn limits ${k.turnMin} to ${k.turnMax}.`)
  })
  if (bad.length) return { blocked: bad.slice(0, 5) }
  const comment = (t: string) => `(${t.replace(/[()]/g, ' ').slice(0, 100)})`
  const out = [
    comment('SIMULTANEOUS MULTI-AXIS - EXPERIMENTAL - NOT PROVEN ON A MACHINE'),
    comment(input.label),
    comment(`KINEMATICS TYPED AND CONFIRMED ${k.confirmedAt}`),
    comment(`TCP WORD AS TYPED BY THE SHOP, FROM: ${k.tcp.manualRef}`),
    comment('PROVE OUT WITH THE TOOL RAISED, SLOW RAPID, HAND ON THE STOP'),
    'G90',
  ]
  const axisA = k.tiltAxis
  input.points.forEach((p, i) => {
    if (i === 0) { out.push(...k.tcp!.on.split('\n').map(l => l.trim()).filter(Boolean)) }
    const moves = `X${num(p.x)} Y${num(p.y)} Z${num(p.z)} ${axisA}${num(p.a)} C${num(p.c)}`
    out.push(p.rapid || i === 0 ? `G0 ${moves}` : `G1 ${moves}${i === 1 || input.points[i - 1].rapid ? ` F${Math.round(input.feed)}` : ''}`)
  })
  out.push(...k.tcp.off.split('\n').map(l => l.trim()).filter(Boolean), 'M30')
  return { program: out.join('\n') }
}
