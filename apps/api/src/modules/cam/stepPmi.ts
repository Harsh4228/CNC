// Semantic PMI of a STEP AP242 file: the sizes, tolerances and fits the designer put on the 3D model, tied to its faces.
// What it reads (CAx-IF recommended practice for semantic PMI):
//  - DIMENSIONAL_SIZE ('diameter', 'radius', 'thickness' …) on a SHAPE_ASPECT, whose faces are found through
//    GEOMETRIC_ITEM_SPECIFIC_USAGE (and the members of a pattern through SHAPE_ASPECT_RELATIONSHIP);
//  - its value from DIMENSIONAL_CHARACTERISTIC_REPRESENTATION (nominal value, or lower / upper limit);
//  - PLUS_MINUS_TOLERANCE with TOLERANCE_VALUE (deviations) or LIMITS_AND_FITS (an ISO 286 fit such as H7);
//  - DIMENSIONAL_LOCATION (a distance between two faces) and geometric tolerances (position, flatness, runout …) with
//    their datum letters, as information.
// Graphic-only PMI (lines and text drawn in 3D) carries no values a program can read: that is said. NX .prt and
// Parasolid files carry no PMI that can be read here: in NX export STEP AP242 with "PMI: semantic" to bring it.
import { stepUnitToMm } from '@/services/model3d'
import { isoFit } from '@/services/drawingNormalize/tolerances'
import { Ref, type Entity, type Val, parseEntities } from './stepParse'

export interface PmiFace {
  surface: 'CYL' | 'CONE' | 'PLANE' | 'SPHERE' | 'TORUS' | 'OTHER'
  /** Diameter of a cylinder / sphere face, mm */
  dia: number | null
  /** true: a bore or hole (the face looks at its axis); false: an outside diameter; null: not a round face */
  internal: boolean | null
}
export type PmiSizeKind = 'DIAMETER' | 'RADIUS' | 'SPHERE_DIAMETER' | 'THICKNESS' | 'LENGTH' | 'ANGLE' | 'OTHER'
export interface PmiSize {
  kind: PmiSizeKind
  name: string
  /** mm (degrees for an angle) */
  nominal: number | null
  /** The limits of size, mm; null when the model gives no tolerance */
  upper: number | null
  lower: number | null
  /** ISO 286 fit, e.g. 'H7' */
  fit: string | null
  faces: PmiFace[]
}
export interface PmiLocation { name: string; nominal: number | null; upper: number | null; lower: number | null }
export interface PmiTolerance { kind: string; value: number | null; datums: string[]; faces: PmiFace[] }
export interface StepPmi {
  sizes: PmiSize[]
  locations: PmiLocation[]
  tolerances: PmiTolerance[]
  /** The datum letters the model defines */
  datums: string[]
  /** The file shows PMI as drawn lines / text only: no values to read */
  graphicOnly: boolean
}

const EMPTY: StepPmi = { sizes: [], locations: [], tolerances: [], datums: [], graphicOnly: false }
const SEMANTIC = /DIMENSIONAL_SIZE|DIMENSIONAL_LOCATION|_TOLERANCE\s*\(|GEOMETRIC_TOLERANCE|DATUM\s*\(/
const GRAPHIC = /ANNOTATION_CURVE_OCCURRENCE|ANNOTATION_PLACEHOLDER_OCCURRENCE|TESSELLATED_ANNOTATION_OCCURRENCE|DRAUGHTING_CALLOUT/
const round4 = (n: number) => Math.round(n * 10_000) / 10_000

const TOLERANCE_KINDS: Record<string, string> = {
  POSITION_TOLERANCE: 'position', FLATNESS_TOLERANCE: 'flatness', STRAIGHTNESS_TOLERANCE: 'straightness',
  ROUNDNESS_TOLERANCE: 'roundness', CYLINDRICITY_TOLERANCE: 'cylindricity', PARALLELISM_TOLERANCE: 'parallelism',
  PERPENDICULARITY_TOLERANCE: 'perpendicularity', ANGULARITY_TOLERANCE: 'angularity', COAXIALITY_TOLERANCE: 'coaxiality',
  CONCENTRICITY_TOLERANCE: 'concentricity', SYMMETRY_TOLERANCE: 'symmetry', CIRCULAR_RUNOUT_TOLERANCE: 'circular runout',
  TOTAL_RUNOUT_TOLERANCE: 'total runout', LINE_PROFILE_TOLERANCE: 'line profile', SURFACE_PROFILE_TOLERANCE: 'surface profile',
}

/** The PMI of a STEP file; empty when it has none (or is not STEP) */
export function readStepPmi(text: string): StepPmi {
  if (!/ISO-10303-21/.test(text.slice(0, 2000))) return EMPTY
  const semantic = SEMANTIC.test(text)
  if (!semantic) return { ...EMPTY, graphicOnly: GRAPHIC.test(text) }
  const { factor } = stepUnitToMm(text)
  const ents = parseEntities(text)
  const get = (v: Val | undefined): Entity | undefined => (v instanceof Ref ? ents.get(v.id) : undefined)
  const idOf = (v: Val | undefined) => (v instanceof Ref ? v.id : -1)
  /** The arguments of an entity or of one part of a complex entity */
  const partArgs = (e: Entity | undefined, part: string): Val[] | null => (!e ? null : e.type === part ? e.args : e.parts?.[part] ?? null)

  // Faces of each shape aspect: GISU links, and pattern members through SHAPE_ASPECT_RELATIONSHIP
  const gisu = new Map<number, number[]>()
  const members = new Map<number, number[]>()
  for (const e of ents.values()) {
    if (e.type === 'GEOMETRIC_ITEM_SPECIFIC_USAGE') {
      const list = gisu.get(idOf(e.args[2])) ?? []
      list.push(idOf(e.args[4]))
      gisu.set(idOf(e.args[2]), list)
    } else if (e.type === 'SHAPE_ASPECT_RELATIONSHIP' || e.type === 'FEATURE_FOR_DATUM_TARGET_RELATIONSHIP') {
      const list = members.get(idOf(e.args[2])) ?? []
      list.push(idOf(e.args[3]))
      members.set(idOf(e.args[2]), list)
    }
  }
  const faceOf = (id: number): PmiFace | null => {
    const f = ents.get(id)
    if (f?.type !== 'ADVANCED_FACE') return null
    const s = get(f.args[2])
    const same = f.args[3] !== false
    const r = typeof s?.args[2] === 'number' ? s.args[2] * factor : null
    switch (s?.type) {
      case 'CYLINDRICAL_SURFACE': return { surface: 'CYL', dia: r === null ? null : round4(2 * r), internal: !same }
      case 'SPHERICAL_SURFACE': return { surface: 'SPHERE', dia: r === null ? null : round4(2 * r), internal: !same }
      case 'CONICAL_SURFACE': return { surface: 'CONE', dia: null, internal: !same }
      case 'TOROIDAL_SURFACE': return { surface: 'TORUS', dia: null, internal: null }
      case 'PLANE': return { surface: 'PLANE', dia: null, internal: null }
      default: return { surface: 'OTHER', dia: null, internal: null }
    }
  }
  const facesOf = (aspect: number, depth = 0): PmiFace[] => {
    if (depth > 4) return []
    const own = (gisu.get(aspect) ?? []).map(faceOf).filter((f): f is PmiFace => !!f)
    return [...own, ...(members.get(aspect) ?? []).flatMap(m => facesOf(m, depth + 1))]
  }

  // A measure: simple (…_MEASURE_WITH_UNIT(value, unit)), MEASURE_REPRESENTATION_ITEM(name, value, unit), or complex
  const measure = (v: Val | undefined): { value: number; name: string } | null => {
    const e = get(v)
    if (!e) return null
    const scale = (unit: Val | undefined, value: number) => {
      // Angles stay as they are; lengths go to mm with the file's length unit
      const u = get(unit)
      const angle = !!u && (u.type === 'COMPLEX' ? false : /ANGLE/.test(u.type))
      return angle ? value : value * factor
    }
    const angular = (type: string) => /PLANE_ANGLE/.test(type)
    if (e.type === 'COMPLEX') {
      const mwu = e.parts?.MEASURE_WITH_UNIT
      if (!mwu || typeof mwu[0] !== 'number') return null
      const name = typeof e.parts?.REPRESENTATION_ITEM?.[0] === 'string' ? e.parts.REPRESENTATION_ITEM[0] as string : ''
      const isAngle = Object.keys(e.parts ?? {}).some(angular)
      return { value: isAngle ? mwu[0] : mwu[0] * factor, name }
    }
    if (e.type === 'MEASURE_REPRESENTATION_ITEM' && typeof e.args[1] === 'number') return { value: scale(e.args[2], e.args[1]), name: String(e.args[0] ?? '') }
    if (/MEASURE_WITH_UNIT$/.test(e.type) && typeof e.args[0] === 'number') return { value: angular(e.type) ? e.args[0] : e.args[0] * factor, name: '' }
    return null
  }

  // Values of each dimension (by the dimension's id)
  const values = new Map<number, { nominal: number | null; upper: number | null; lower: number | null }>()
  for (const e of ents.values()) {
    if (e.type !== 'DIMENSIONAL_CHARACTERISTIC_REPRESENTATION') continue
    const rep = get(e.args[1])
    const items = Array.isArray(rep?.args[1]) ? rep.args[1] : []
    const out = { nominal: null as number | null, upper: null as number | null, lower: null as number | null }
    for (const it of items) {
      const m = measure(it)
      if (!m) continue
      const name = m.name.toLowerCase()
      if (name.includes('upper')) out.upper = m.value
      else if (name.includes('lower')) out.lower = m.value
      else if (out.nominal === null) out.nominal = m.value
    }
    values.set(idOf(e.args[0]), out)
  }
  // Tolerances of each dimension: deviations, or a fit
  const tolerance = new Map<number, { plus: number; minus: number } | { fit: string }>()
  for (const e of ents.values()) {
    if (e.type !== 'PLUS_MINUS_TOLERANCE') continue
    const range = get(e.args[0])
    if (range?.type === 'TOLERANCE_VALUE') {
      const low = measure(range.args[0]), up = measure(range.args[1])
      if (low && up) tolerance.set(idOf(e.args[1]), { minus: low.value, plus: up.value })
    } else if (range?.type === 'LIMITS_AND_FITS') {
      const labels = range.args.slice(0, 3).map(a => (typeof a === 'string' ? a.trim() : ''))
      const whole = labels.find(l => /^[A-Za-z]{1,2}\d{1,2}$/.test(l))
      const letters = labels.find(l => /^[A-Za-z]{1,2}$/.test(l)), grade = labels.find(l => /^\d{1,2}$/.test(l))
      const fit = whole ?? (letters && grade ? `${letters}${grade}` : null)
      if (fit) tolerance.set(idOf(e.args[1]), { fit })
    }
  }

  const kindOf = (name: string): PmiSizeKind => {
    const n = name.toLowerCase()
    if (n.includes('spherical diameter')) return 'SPHERE_DIAMETER'
    if (n.includes('diameter')) return 'DIAMETER'
    if (n.includes('radius')) return 'RADIUS'
    if (n.includes('thickness')) return 'THICKNESS'
    if (n.includes('angle')) return 'ANGLE'
    if (n.includes('length') || n.includes('distance') || n.includes('width') || n.includes('height')) return 'LENGTH'
    return 'OTHER'
  }
  const limitsOf = (id: number, nominal: number | null, given: { upper: number | null; lower: number | null }, kind: PmiSizeKind) => {
    if (given.upper !== null && given.lower !== null) return { upper: given.upper, lower: given.lower, fit: null }
    const tol = tolerance.get(id)
    if (!tol || nominal === null) return { upper: null, lower: null, fit: null }
    if ('fit' in tol) {
      // A fit is on the diameter: a radius's fit is the fit of twice it, halved
      const size = kind === 'RADIUS' ? 2 * nominal : nominal
      const dev = isoFit(tol.fit, size)
      if (!dev) return { upper: null, lower: null, fit: tol.fit }
      const k = kind === 'RADIUS' ? 0.5 : 1
      return { upper: round4(nominal + dev.upper * k), lower: round4(nominal + dev.lower * k), fit: tol.fit }
    }
    return { upper: round4(nominal + tol.plus), lower: round4(nominal + tol.minus), fit: null }
  }

  const sizes: PmiSize[] = []
  const locations: PmiLocation[] = []
  const tolerances: PmiTolerance[] = []
  const datums: string[] = []
  for (const [id, e] of ents) {
    const size = partArgs(e, 'DIMENSIONAL_SIZE') ?? partArgs(e, 'DIMENSIONAL_SIZE_WITH_PATH')
    if (size) {
      const name = typeof size[1] === 'string' ? size[1] : ''
      const kind = kindOf(name)
      const faces = facesOf(idOf(size[0]))
      const v = values.get(id) ?? { nominal: null, upper: null, lower: null }
      // A size with no value written: the model's own diameter
      const round = faces.find(f => f.dia !== null)
      const nominal = v.nominal !== null ? round4(v.nominal) : kind === 'DIAMETER' && round ? round.dia : kind === 'RADIUS' && round ? round4(round.dia! / 2) : null
      const lim = limitsOf(id, nominal, v, kind)
      sizes.push({ kind, name, nominal, upper: lim.upper, lower: lim.lower, fit: lim.fit, faces })
      continue
    }
    if (e.type === 'DIMENSIONAL_LOCATION' || e.type === 'DIMENSIONAL_LOCATION_WITH_PATH' || e.type === 'DIRECTED_DIMENSIONAL_LOCATION') {
      const v = values.get(id) ?? { nominal: null, upper: null, lower: null }
      const lim = limitsOf(id, v.nominal, v, 'LENGTH')
      locations.push({ name: typeof e.args[0] === 'string' ? e.args[0] : '', nominal: v.nominal === null ? null : round4(v.nominal), upper: lim.upper, lower: lim.lower })
      continue
    }
    if (e.type === 'DATUM') {
      const letter = e.args[4]
      if (typeof letter === 'string' && letter.trim()) datums.push(letter.trim())
      continue
    }
    // A geometric tolerance: simple (FLATNESS_TOLERANCE(name, description, magnitude, aspect)) or complex
    const kindName = e.type === 'COMPLEX' ? Object.keys(e.parts ?? {}).find(k => TOLERANCE_KINDS[k]) : TOLERANCE_KINDS[e.type] ? e.type : undefined
    if (!kindName) continue
    const args = e.type === 'COMPLEX' ? e.parts?.GEOMETRIC_TOLERANCE ?? null : e.args
    if (!args) continue
    const value = measure(args[2])?.value ?? null
    // Datum letters, from the datum system or the references, in order
    const refs = e.type === 'COMPLEX' ? e.parts?.GEOMETRIC_TOLERANCE_WITH_DATUM_REFERENCE?.[0] : e.args[4]
    const letters: string[] = []
    const walk = (v: Val | undefined, depth: number) => {
      if (depth > 5 || v == null) return
      if (Array.isArray(v)) { for (const x of v) walk(x, depth); return }
      const r = get(v)
      if (!r) return
      if (r.type === 'DATUM') { const l = r.args[4]; if (typeof l === 'string' && l.trim() && !letters.includes(l.trim())) letters.push(l.trim()); return }
      if (/DATUM_SYSTEM|DATUM_REFERENCE/.test(r.type)) for (const a of r.args) walk(a, depth + 1)
    }
    walk(refs, 0)
    tolerances.push({ kind: TOLERANCE_KINDS[kindName], value: value === null ? null : round4(value), datums: letters, faces: facesOf(idOf(args[3])) })
  }
  return { sizes, locations, tolerances, datums: [...new Set(datums)].sort(), graphicOnly: !sizes.length && !tolerances.length && GRAPHIC.test(text) }
}

const mm = (v: number) => String(round4(v))
const faceWord = (faces: PmiFace[]) => {
  if (!faces.length) return ''
  const f = faces[0]
  const what = f.surface === 'CYL' ? (f.internal ? 'bore / hole' : 'outside diameter') : f.surface === 'PLANE' ? 'flat face' : f.surface === 'CONE' ? 'cone' : f.surface === 'SPHERE' ? 'sphere' : 'face'
  return ` on ${faces.length > 1 ? `${faces.length} faces (${what})` : `${/^[aeiou]/.test(what) ? 'an' : 'a'} ${what}`}`
}

/** The PMI in lines for the process planner (AI) and the plan's notes */
export function pmiSummaryLines(pmi: StepPmi): string[] {
  if (pmi.graphicOnly) return ['The 3D model shows PMI only as drawn lines and text: no sizes can be read from it. Export the model as STEP AP242 with semantic PMI to bring them.']
  if (!pmi.sizes.length && !pmi.tolerances.length && !pmi.locations.length) return []
  const sym = (k: PmiSizeKind) => (k === 'DIAMETER' ? 'Ø' : k === 'RADIUS' ? 'R' : k === 'SPHERE_DIAMETER' ? 'SØ' : '')
  const lines = ['PMI in the 3D model (sizes and tolerances the designer put on the model; the drawing still governs):']
  for (const s of pmi.sizes) {
    if (s.nominal === null) continue
    const limits = s.upper !== null && s.lower !== null ? ` (${mm(s.lower)}–${mm(s.upper)})` : ''
    lines.push(`- ${sym(s.kind)}${mm(s.nominal)}${s.fit ? ` ${s.fit}` : ''}${limits}${s.kind === 'THICKNESS' || s.kind === 'LENGTH' ? ` ${s.name}` : ''}${faceWord(s.faces)}`)
  }
  for (const l of pmi.locations) {
    if (l.nominal === null) continue
    lines.push(`- distance ${mm(l.nominal)}${l.upper !== null && l.lower !== null ? ` (${mm(l.lower)}–${mm(l.upper)})` : ''}`)
  }
  for (const t of pmi.tolerances) lines.push(`- ${t.kind}${t.value !== null ? ` ${mm(t.value)}` : ''}${t.datums.length ? ` to ${t.datums.join('|')}` : ''}${faceWord(t.faces)}`)
  return lines
}

export interface PmiTarget { dia: number; bore: boolean; aim: number; name: string }

/**
 * The aim of each straight diameter of the model that the PMI gives limits for: the middle of the tolerance. A size
 * tied to faces matches by the face's own diameter; a size with no faces by its nominal (± 0.05).
 */
export function pmiTargets(pmi: StepPmi, diameters: { dia: number; bore: boolean }[]): PmiTarget[] {
  const out: PmiTarget[] = []
  for (const { dia, bore } of diameters) {
    const fits = (s: PmiSize) => {
      if (s.upper === null || s.lower === null || (s.kind !== 'DIAMETER' && s.kind !== 'RADIUS')) return false
      const f = s.kind === 'RADIUS' ? 2 : 1
      if (s.faces.length) return s.faces.some(x => x.surface === 'CYL' && x.dia !== null && Math.abs(x.dia - dia) < 0.002 && x.internal === bore)
      return s.nominal !== null && Math.abs(s.nominal * f - dia) <= 0.05
    }
    const s = pmi.sizes.find(fits)
    if (!s) continue
    const f = s.kind === 'RADIUS' ? 2 : 1
    out.push({ dia, bore, aim: round4((s.upper! + s.lower!) / 2 * f), name: `${s.kind === 'RADIUS' ? 'R' : 'Ø'}${mm(s.nominal!)}${s.fit ? ` ${s.fit}` : ''} (model PMI)` })
  }
  return out
}
