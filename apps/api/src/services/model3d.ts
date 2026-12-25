// Reads what a 3D model file can tell without CAD software: overall size, volume and the diameters of its round
// faces.
//   - STEP (AP203 / AP214 / AP242, text): read here directly.
//   - IGES, Parasolid (.x_t text, .x_b binary) and the part files of the Parasolid-based CAD programs — NX .prt,
//     SolidWorks .sldprt, Solid Edge .par / .psm — through the CAM readers (modules/cam): the real faces of the solid.
//   - STL and OBJ meshes: size and volume.
// Creo, Inventor and CATIA files use closed kernels: they are kept as files and the reason says what to export.
//
// Used as supporting data next to the finish drawing: when the drawing is read (fills gaps, cross-checks), when the
// process is planned and when a setup plan is made. The drawing stays authoritative.
import fs from 'fs'
import path from 'path'
import type { Solid } from '@/modules/cam/step'

export interface ModelGeometry {
  format: 'STEP' | 'STL' | 'IGES' | 'PARASOLID' | 'OBJ'
  /** Product name stored in the STEP file */
  partName: string | null
  /** Overall size along the model's own X / Y / Z, mm (STEP: from every point in the file — close, not exact) */
  sizeMm: { x: number; y: number; z: number }
  /** Solid volume, cm³ (a closed mesh, or a solid whose every face could be meshed); × density = finished weight */
  volumeCm3: number | null
  /** Diameters of cylindrical faces (holes and turned diameters), mm, with how many faces have each — solids only */
  diameters: Array<{ mm: number; faces: number }>
  /** What the numbers are based on (units, approximations) */
  notes: string[]
}

/** Solid models know their round faces exactly; a mesh (STL, OBJ) does not */
export const hasExactFaces = (g: ModelGeometry) => g.format !== 'STL' && g.format !== 'OBJ'

const SOLID_FILES = ['.igs', '.iges', '.x_t', '.x_b', '.xmt_txt', '.xmt_bin', '.prt', '.sldprt', '.par', '.psm']
export const MODEL_READABLE = ['.step', '.stp', '.stl', '.obj', ...SOLID_FILES]
export const isReadableModel = (file: string) => MODEL_READABLE.includes(path.extname(file).toLowerCase())

const MAX_BYTES = 60 * 1024 * 1024
/** Native part files also hold previews and light-weight copies: only their solid is read */
const MAX_NATIVE_BYTES = 150 * 1024 * 1024
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d

/** The model file → its geometry, or null for a format that cannot be read (never throws for bad content). */
export async function readModelGeometry(filePath: string): Promise<ModelGeometry | null> {
  return (await measureModel(filePath)).geometry
}

/** The geometry, or why there is none, in plain words ("x.ipt is an Inventor file … export STEP") */
export async function measureModel(filePath: string, fileName = path.basename(filePath)): Promise<{ geometry: ModelGeometry | null; why: string | null }> {
  const ext = path.extname(filePath).toLowerCase()
  if (!isReadableModel(filePath)) {
    const { nativeRefusal } = await import('@/modules/cam/nativeCad')
    const head = await fs.promises.readFile(filePath).then((b) => b.subarray(0, 64)).catch(() => Buffer.alloc(0))
    return { geometry: null, why: nativeRefusal(head, fileName) }
  }
  const stat = await fs.promises.stat(filePath).catch(() => null)
  const max = ['.prt', '.sldprt', '.par', '.psm'].includes(ext) ? MAX_NATIVE_BYTES : MAX_BYTES
  if (!stat || stat.size === 0) return { geometry: null, why: `${fileName}: the file is empty or missing` }
  if (stat.size > max) return { geometry: null, why: `${fileName} is over ${max / 1024 / 1024} MB: export only the one part as STEP` }
  const buf = await fs.promises.readFile(filePath)
  try {
    if (ext === '.stl') return orWhy(readStl(buf), fileName)
    if (ext === '.obj') return orWhy(readObj(buf.toString('latin1')), fileName)
    if (ext === '.step' || ext === '.stp') return orWhy(readStep(buf.toString('latin1')), fileName)
    const { solid, format } = await readSolidFile(buf, ext, fileName)
    return orWhy(geometryFromSolid(solid, format, { volumeMm3: await solidVolume(solid) }), fileName)
  } catch (err) {
    const why = (err as Error)?.message || `${fileName} could not be read`
    console.warn('[model3d] could not read', fileName, why)
    return { geometry: null, why }
  }
}

const orWhy = (geometry: ModelGeometry | null, fileName: string) =>
  ({ geometry, why: geometry ? null : `${fileName}: no geometry could be measured in this file` })

/** IGES, Parasolid and native part files → the CAM reader's solid (loaded when needed: the CAM readers import this file) */
async function readSolidFile(buf: Buffer, ext: string, fileName: string): Promise<{ solid: Solid; format: ModelGeometry['format'] }> {
  if (ext === '.igs' || ext === '.iges') {
    const { readIgesSolid } = await import('@/modules/cam/iges')
    return { solid: readIgesSolid(buf.toString('latin1')), format: 'IGES' }
  }
  if (ext === '.x_t' || (ext === '.xmt_txt' && buf.indexOf('**PARASOLID') >= 0 && buf.indexOf('FORMAT=binary') < 0)) {
    const { readParasolidSolid } = await import('@/modules/cam/parasolid')
    return { solid: readParasolidSolid(buf.toString('latin1')), format: 'PARASOLID' }
  }
  const { readNativeSolid } = await import('@/modules/cam/nativeCad')
  return { solid: readNativeSolid(buf, fileName), format: 'PARASOLID' }
}

/** The volume of a solid whose every face meshes into a closed skin, mm³; null otherwise (a hole in the skin would lie) */
async function solidVolume(solid: Solid): Promise<number | null> {
  if (solid.freeform || !solid.faces.length || solid.faces.length > 5000) return null
  const { meshSolid, meshVolume, openEdges } = await import('@/modules/cam/mesh')
  const { mesh, skipped } = meshSolid(solid)
  if (skipped || !mesh.tris.length || openEdges(mesh) > 0) return null
  return Math.abs(meshVolume(mesh))
}

/** A solid's overall size (over the points along every edge, arcs included), its round faces and the volume when known */
export function geometryFromSolid(solid: Solid, format: ModelGeometry['format'], mesh?: { volumeMm3: number | null }): ModelGeometry | null {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  let points = 0
  const take = (p: readonly number[]) => {
    for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k] }
    points++
  }
  for (const f of solid.faces) {
    for (const p of f.pts) take(p)
    for (const loop of f.bounds) for (const use of loop) for (const p of use.pts) take(p)
  }
  if (points < 4) return null

  const byDia = new Map<number, number>()
  for (const f of solid.faces) {
    if (f.kind !== 'CYL' || !(f.R > 0)) continue
    const d = round(f.R * 2, 3)
    byDia.set(d, (byDia.get(d) ?? 0) + 1)
  }
  const diameters = [...byDia].map(([mm, faces]) => ({ mm, faces })).sort((a, b) => b.mm - a.mm).slice(0, 40)
  const volumeMm3 = mesh?.volumeMm3 ?? null
  const notes = [solid.unitNote]
  if (solid.freeform) notes.push(`${solid.freeform} free-form faces (fillets, blends) are not measured one by one; the overall size includes their edges`)
  return {
    format,
    partName: null,
    sizeMm: { x: round(max[0] - min[0], 1), y: round(max[1] - min[1], 1), z: round(max[2] - min[2], 1) },
    volumeCm3: volumeMm3 && volumeMm3 > 0 ? round(volumeMm3 / 1000, 1) : null,
    diameters,
    notes,
  }
}

// ── OBJ (a mesh, like STL) ────────────────────────────────────────────────────

function readObj(text: string): ModelGeometry | null {
  const v: number[][] = []
  const tris: number[][] = []
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('v ')) {
      const c = line.trim().split(/\s+/).slice(1, 4).map(Number)
      if (c.length === 3 && c.every(Number.isFinite)) v.push(c)
    } else if (line.startsWith('f ')) {
      // "f 1 2 3", "f 1/1/1 2/2/2 …", negative = counted from the end; a polygon is cut into a fan
      const idx = line.trim().split(/\s+/).slice(1).map((w) => {
        const n = Number.parseInt(w.split('/')[0], 10)
        return n < 0 ? v.length + n : n - 1
      })
      for (let k = 1; k + 1 < idx.length; k++) {
        const [a, b, c] = [v[idx[0]], v[idx[k]], v[idx[k + 1]]]
        if (a && b && c) tris.push([...a, ...b, ...c])
      }
    }
  }
  if (!tris.length) return null
  const g = meshGeometry(tris)
  return { format: 'OBJ', partName: null, ...g, diameters: [], notes: ['OBJ has no unit — read as mm', 'Volume assumes a closed mesh'] }
}

/** Box and volume of triangles [ax ay az bx by bz cx cy cz] */
function meshGeometry(tris: number[][]): Pick<ModelGeometry, 'sizeMm' | 'volumeCm3'> {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  let vol6 = 0
  for (const t of tris) {
    for (let p = 0; p < 9; p += 3) for (let k = 0; k < 3; k++) {
      const c = t[p + k]; if (c < min[k]) min[k] = c; if (c > max[k]) max[k] = c
    }
    // Signed volume of the tetrahedron (origin, a, b, c)
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = t
    vol6 += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)
  }
  const volumeMm3 = Math.abs(vol6) / 6
  return {
    sizeMm: { x: round(max[0] - min[0], 1), y: round(max[1] - min[1], 1), z: round(max[2] - min[2], 1) },
    volumeCm3: volumeMm3 > 0 ? round(volumeMm3 / 1000, 1) : null,
  }
}

// ── STEP ─────────────────────────────────────────────────────────────────────

const NUM = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[Ee][-+]?\\d+)?'

export function stepUnitToMm(text: string): { factor: number; note: string } {
  if (/CONVERSION_BASED_UNIT\s*\(\s*'INCH'/i.test(text)) return { factor: 25.4, note: 'Model in inches, converted to mm' }
  if (/SI_UNIT\s*\(\s*\.MILLI\.\s*,\s*\.METRE\.\s*\)/i.test(text)) return { factor: 1, note: 'Model in mm' }
  if (/SI_UNIT\s*\(\s*\.CENTI\.\s*,\s*\.METRE\.\s*\)/i.test(text)) return { factor: 10, note: 'Model in cm, converted to mm' }
  if (/SI_UNIT\s*\(\s*\$\s*,\s*\.METRE\.\s*\)/i.test(text)) return { factor: 1000, note: 'Model in metres, converted to mm' }
  return { factor: 1, note: 'Unit not stated in the model — read as mm' }
}

function readStep(text: string): ModelGeometry | null {
  if (!/ISO-10303-21/.test(text.slice(0, 2000))) return null
  const { factor, note } = stepUnitToMm(text)

  // Overall size: every point of the geometry (B-spline control points can sit slightly outside the part)
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  const pointRe = new RegExp(`CARTESIAN_POINT\\s*\\(\\s*'[^']*'\\s*,\\s*\\(\\s*(${NUM})\\s*,\\s*(${NUM})\\s*(?:,\\s*(${NUM})\\s*)?\\)`, 'gi')
  let points = 0
  for (const m of text.matchAll(pointRe)) {
    const c = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)]
    if (c.some(v => !Number.isFinite(v))) continue
    for (let k = 0; k < 3; k++) { if (c[k] < min[k]) min[k] = c[k]; if (c[k] > max[k]) max[k] = c[k] }
    points++
  }
  if (points < 4) return null

  // Round faces: CYLINDRICAL_SURFACE('', #placement, radius)
  const byDia = new Map<number, number>()
  const cylRe = new RegExp(`CYLINDRICAL_SURFACE\\s*\\(\\s*'[^']*'\\s*,\\s*#\\d+\\s*,\\s*(${NUM})\\s*\\)`, 'gi')
  for (const m of text.matchAll(cylRe)) {
    const d = round(Number(m[1]) * 2 * factor)
    if (d > 0) byDia.set(d, (byDia.get(d) ?? 0) + 1)
  }
  const diameters = [...byDia].map(([mm, faces]) => ({ mm, faces })).sort((a, b) => b.mm - a.mm).slice(0, 40)

  const name = /PRODUCT\s*\(\s*'([^']{1,120})'/i.exec(text)?.[1]?.trim() || null
  return {
    format: 'STEP',
    partName: name,
    sizeMm: { x: round((max[0] - min[0]) * factor, 1), y: round((max[1] - min[1]) * factor, 1), z: round((max[2] - min[2]) * factor, 1) },
    volumeCm3: null,
    diameters,
    notes: [note, 'Overall size is measured over every point in the file — close to the real size, not exact'],
  }
}

// ── STL ──────────────────────────────────────────────────────────────────────

function readStl(buf: Buffer): ModelGeometry | null {
  const tris: number[][] = []
  const isBinary = buf.length >= 84 && 84 + buf.readUInt32LE(80) * 50 === buf.length
  if (isBinary) {
    const n = buf.readUInt32LE(80)
    for (let i = 0; i < n; i++) {
      const o = 84 + i * 50 + 12
      tris.push([0, 1, 2, 3, 4, 5, 6, 7, 8].map(k => buf.readFloatLE(o + k * 4)))
    }
  } else {
    const text = buf.toString('latin1')
    const v = [...text.matchAll(new RegExp(`vertex\\s+(${NUM})\\s+(${NUM})\\s+(${NUM})`, 'gi'))].map(m => [Number(m[1]), Number(m[2]), Number(m[3])])
    for (let i = 0; i + 2 < v.length; i += 3) tris.push([...v[i], ...v[i + 1], ...v[i + 2]])
  }
  if (!tris.length) return null

  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  let vol6 = 0
  for (const t of tris) {
    for (let p = 0; p < 9; p += 3) for (let k = 0; k < 3; k++) {
      const c = t[p + k]; if (c < min[k]) min[k] = c; if (c > max[k]) max[k] = c
    }
    // Signed volume of the tetrahedron (origin, a, b, c)
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = t
    vol6 += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)
  }
  const volumeMm3 = Math.abs(vol6) / 6
  return {
    format: 'STL',
    partName: null,
    sizeMm: { x: round(max[0] - min[0], 1), y: round(max[1] - min[1], 1), z: round(max[2] - min[2], 1) },
    volumeCm3: volumeMm3 > 0 ? round(volumeMm3 / 1000, 1) : null,
    diameters: [],
    notes: ['STL has no unit — read as mm', 'Volume assumes a closed mesh'],
  }
}

/** The geometry as plain lines for an AI prompt (data, not instructions). */
export function modelSummaryText(g: ModelGeometry): string {
  const lines = [
    `Format: ${g.format}${g.partName ? `, part name in the file: ${g.partName}` : ''}`,
    `Overall size (model axes): ${g.sizeMm.x} × ${g.sizeMm.y} × ${g.sizeMm.z} mm`,
  ]
  if (g.volumeCm3) lines.push(`Solid volume: ${g.volumeCm3} cm³`)
  if (g.diameters.length) lines.push(`Cylindrical faces (holes or turned diameters), diameter mm × number of faces: ${g.diameters.map(d => `Ø${d.mm}×${d.faces}`).join(', ')}`)
  lines.push(...g.notes.map(n => `Note: ${n}`))
  return lines.join('\n')
}
