// By-hand extras that are not an operation of their own: pattern / mirror / order of an operation's features, and the
// per-side setup (safe height, milling direction), machine limits and gun drill limits. Turned into what the server
// takes, or a plain message. The server checks everything again.
import type { CamHandMore, CamManualOperation, CamTransform } from './api'

export interface TransformForm {
  pattern: 'NONE' | 'LINEAR' | 'CIRCULAR'
  count: string; dx: string; dy: string; step: string; cx: string; cy: string
  mirror: 'NONE' | 'X' | 'Y' | 'XY'
  rotAngle: string; rotCx: string; rotCy: string
  scaleFactor: string; scaleCx: string; scaleCy: string
  order: 'PICKED' | 'NEAREST'
}
export const EMPTY_TRANSFORM: TransformForm = { pattern: 'NONE', count: '4', dx: '', dy: '', step: '', cx: '0', cy: '0', mirror: 'NONE', rotAngle: '', rotCx: '0', rotCy: '0', scaleFactor: '', scaleCx: '0', scaleCy: '0', order: 'PICKED' }

const num = (v: string) => (v.trim() === '' ? undefined : Number(v))

/** The fields to add to an operation, or an error that stops the Add button */
export function buildTransform(f: TransformForm): { fields: Pick<CamManualOperation, 'transform' | 'order'> } | { error: string } {
  const t: CamTransform = {}
  if (f.pattern === 'LINEAR') {
    const count = Number(f.count), dx = num(f.dx) ?? 0, dy = num(f.dy) ?? 0
    if (!Number.isInteger(count) || count < 2 || count > 50) return { error: 'The number of places must be a whole number from 2 to 50' }
    if (!dx && !dy) return { error: 'Give the distance between copies in X or Y' }
    if (![dx, dy].every(Number.isFinite)) return { error: 'The distances must be numbers' }
    t.pattern = { kind: 'LINEAR', count, dx, dy }
  } else if (f.pattern === 'CIRCULAR') {
    const count = Number(f.count), step = num(f.step), cx = num(f.cx) ?? 0, cy = num(f.cy) ?? 0
    if (!Number.isInteger(count) || count < 2 || count > 100) return { error: 'The number of places must be a whole number from 2 to 100' }
    if (!step || !Number.isFinite(step)) return { error: 'Give the angle between copies' }
    if (Math.abs(step) * (count - 1) > 360) return { error: 'Those copies go more than once round the circle' }
    t.pattern = { kind: 'CIRCULAR', count, step, cx, cy }
  }
  if (f.mirror !== 'NONE') t.mirror = f.mirror
  const angle = num(f.rotAngle)
  if (angle !== undefined) {
    if (!Number.isFinite(angle) || !angle || Math.abs(angle) > 360) return { error: 'Rotate needs an angle from -360 to 360 degrees, not 0' }
    t.rotate = { angle, cx: num(f.rotCx) ?? 0, cy: num(f.rotCy) ?? 0 }
  }
  const factor = num(f.scaleFactor)
  if (factor !== undefined) {
    if (!Number.isFinite(factor) || factor < 0.25 || factor > 4 || factor === 1) return { error: 'Scale needs a factor from 0.25 to 4, not 1. A bigger change is not made: the cutter, the walls and the block would no longer match' }
    t.scale = { factor, cx: num(f.scaleCx) ?? 0, cy: num(f.scaleCy) ?? 0 }
  }
  return { fields: { ...(t.pattern || t.mirror || t.rotate || t.scale ? { transform: t } : {}), ...(f.order === 'NEAREST' ? { order: 'NEAREST' as const } : {}) } }
}

/** Words for the operation list */
export function transformSummary(o: CamManualOperation): string {
  const p = o.transform?.pattern, parts: string[] = []
  if (p?.kind === 'LINEAR') parts.push(`${p.count} in a line (${p.dx}, ${p.dy})`)
  if (p?.kind === 'CIRCULAR') parts.push(`${p.count} round a circle, ${p.step}° apart`)
  if (o.transform?.mirror) parts.push(`mirrored about ${o.transform.mirror === 'XY' ? 'X and Y' : o.transform.mirror}`)
  if (o.transform?.rotate) parts.push(`turned ${o.transform.rotate.angle}�`)
  if (o.transform?.scale) parts.push(`scaled by ${o.transform.scale.factor}`)
  if (o.order === 'NEAREST') parts.push('nearest first')
  return parts.join(' · ')
}

/** Moves the feature at `i` by `by` places in the list (the order they are cut in) */
export function moveFeature(ids: string[], i: number, by: number): string[] {
  const j = i + by
  if (j < 0 || j >= ids.length) return ids
  const next = [...ids]
  next.splice(j, 0, ...next.splice(i, 1))
  return next
}

export interface MoreForm {
  safeA: string; safeB: string; dirA: '' | 'CLIMB' | 'CONVENTIONAL'; dirB: '' | 'CLIMB' | 'CONVENTIONAL'
  maxFeed: string; rapidRate: string; toolChangeSec: string
  /** Rotary axes of the machine (from the machine library): wrapping needs them */
  rotary: '' | 'NONE' | 'A' | 'B' | 'AB'
  gunMin: string; gunMax: string; gunRatio: string
}
export const EMPTY_MORE: MoreForm = { safeA: '', safeB: '', dirA: '', dirB: '', maxFeed: '', rapidRate: '', toolChangeSec: '', rotary: '', gunMin: '', gunMax: '', gunRatio: '' }

/** The settings to send, or what is missing. A group left empty is left out. */
export function buildMore(f: MoreForm): { more: CamHandMore } | { error: string } {
  const more: CamHandMore = {}
  for (const side of ['A', 'B'] as const) {
    const v = num(side === 'A' ? f.safeA : f.safeB)
    if (v !== undefined) {
      if (!Number.isFinite(v) || v < 5 || v > 500) return { error: `Safe height of side ${side} must be from 5 to 500 mm above Z0` }
      more.safeBy = { ...more.safeBy, [side]: v }
    }
    const d = side === 'A' ? f.dirA : f.dirB
    if (d) more.directionBy = { ...more.directionBy, [side]: d }
  }
  const m = [f.maxFeed, f.rapidRate, f.toolChangeSec].map(num)
  if (m.some(v => v !== undefined)) {
    if (m.some(v => v === undefined || !Number.isFinite(v) || v < 0)) return { error: 'Give all three machine limits (maximum feed, rapid rate, tool change time), or none' }
    more.machine = { maxFeed: m[0]!, rapidRate: m[1]!, toolChangeSec: m[2]! }
  }
  if (f.rotary) more.machineRotary = f.rotary
  const g = [f.gunMin, f.gunMax, f.gunRatio].map(num)
  if (g.some(v => v !== undefined)) {
    if (g.some(v => v === undefined || !Number.isFinite(v) || v <= 0)) return { error: 'Give all three gun drill limits (smallest, biggest, deepest in diameters), or none' }
    if (g[0]! >= g[1]!) return { error: 'The smallest gun drill must be smaller than the biggest' }
    more.gunDrill = { minDia: g[0]!, maxDia: g[1]!, maxRatio: g[2]! }
  }
  return { more }
}
