// Turns a chosen fixture or holder (from the CAM fixture library or the reference collection) into the numbers the
// simulator's collision check uses (ncSimStock.ts FixtureSettings, ToolDims). Pure functions: the screen decides when to call them.
// A size the preset does not have keeps the simulator's own assumption, and the notes say so, so nothing is silently invented.
import type { CamFixtureKind as FixtureKind } from './api'
import type { FixtureSettings, ToolDims } from './ncSimStock'

/** A saved fixture (numbers as strings) or a reference preset (numbers or null) */
export interface FixtureLike {
  kind: FixtureKind | string
  outerDiaMm?: number | string | null; lengthMm?: number | string | null; jawHeightMm?: number | string | null
  bodyHeightMm?: number | string | null; gaugeLengthMm?: number | string | null; flangeDiaMm?: number | string | null
}
export interface Mapped<T> { value: T; /** Plain-language lines: what came from the preset, what stayed an assumption */ notes: string[] }

const n = (v: number | string | null | undefined): number | null => {
  if (v === null || v === undefined || v === '') return null
  const x = Number(v)
  return Number.isFinite(x) && x > 0 ? x : null
}

/** Lathe chuck / soft jaws, or a vice, into the simulator's fixture settings. `base` holds the current assumptions. */
export function fixtureToSettings(fx: FixtureLike, base: FixtureSettings, partThicknessMm?: number): Mapped<FixtureSettings> {
  const out: FixtureSettings = { ...base }
  const notes: string[] = []
  const take = (label: string, value: number | null, apply: (v: number) => void, keep: number) => {
    if (value === null) notes.push(`${label}: not in the preset, kept ${keep} mm`)
    else { apply(value); notes.push(`${label}: ${value} mm from the preset`) }
  }
  if (fx.kind === 'CHUCK') {
    take('Chuck diameter', n(fx.outerDiaMm), v => { out.chuckDia = v }, base.chuckDia)
    take('Chuck length', n(fx.lengthMm), v => { out.chuckLen = v }, base.chuckLen)
  } else if (fx.kind === 'SOFT_JAWS') {
    take('Jaw length', n(fx.jawHeightMm) ?? n(fx.lengthMm), v => { out.jawLen = v }, base.jawLen)
    take('Jaw outside diameter', n(fx.outerDiaMm), v => { out.jawOD = v }, base.jawOD)
  } else if (fx.kind === 'VICE') {
    const jaw = n(fx.jawHeightMm)
    if (jaw === null) notes.push(`Jaw height: not in the preset, kept ${base.viceGrip} mm grip`)
    else {
      // The grip is how far up the part the jaws reach: never more than the jaw, nor than the part is thick
      const cap = partThicknessMm ? Math.min(jaw, partThicknessMm) : jaw
      out.viceGrip = Math.min(base.viceGrip, cap)
      notes.push(`Jaw height ${jaw} mm from the preset: grip limited to ${out.viceGrip} mm`)
    }
    take('Vice length', n(fx.lengthMm), v => { out.viceLen = v }, base.viceLen)
    const body = n(fx.bodyHeightMm), jawH = n(fx.jawHeightMm)
    if (body !== null && jawH !== null && body > jawH) { out.viceBase = Math.round((body - jawH) * 10) / 10; notes.push(`Base height ${out.viceBase} mm from body minus jaw`) }
    else notes.push(`Base height: not in the preset, kept ${base.viceBase} mm`)
  } else notes.push('This kind of fixture is not part of the collision check (tool holders go to the tool body).')
  return { value: out, notes }
}

/** A tool holder into the tool body: the holder's diameter and how far it reaches back from the tool. */
export function holderToToolDims(fx: FixtureLike, base: ToolDims): Mapped<ToolDims> {
  const out: ToolDims = { ...base }
  const notes: string[] = []
  if (fx.kind !== 'HOLDER') return { value: out, notes: ['Only a tool holder changes the tool body.'] }
  const dia = n(fx.outerDiaMm), gauge = n(fx.gaugeLengthMm)
  if (dia === null) notes.push(`Holder diameter: not in the preset, kept ${base.holderDia} mm`)
  else { out.holderDia = dia; notes.push(`Holder diameter ${dia} mm from the preset`) }
  if (gauge === null) notes.push(`Holder length: not in the preset, kept ${base.holderLen} mm`)
  else {
    // Gauge length runs from the flange face to the nose, so it is the holder's length behind the tool's shank
    out.holderLen = gauge; notes.push(`Holder length ${gauge} mm (gauge length)`)
  }
  const flange = n(fx.flangeDiaMm)
  if (flange !== null && dia !== null && flange > dia) notes.push(`The flange (${flange} mm) is wider than the nose: the check uses the nose, so keep clear of the flange near the part`)
  return { value: out, notes }
}
