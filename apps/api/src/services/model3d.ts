// Reads what a 3D model file can tell without CAD software: overall size, volume and the diameters of its round
// faces. STEP (AP203 / AP214 / AP242, a text format) and STL (text or binary) only — native SolidWorks / Parasolid /
// Inventor files are closed binary formats and are kept as files only.
//
// Used as supporting data next to the finish drawing: when the drawing is read (fills gaps, cross-checks), when the
// process is planned and when a setup plan is made. The drawing stays authoritative.
import fs from 'fs'
import path from 'path'

export interface ModelGeometry {
  format: 'STEP' | 'STL'
  /** Product name stored in the STEP file */
  partName: string | null
  /** Overall size along the model's own X / Y / Z, mm (STEP: from every point in the file — close, not exact) */
  sizeMm: { x: number; y: number; z: number }
  /** Solid volume, cm³ (STL only — a closed mesh); × density = finished weight */
  volumeCm3: number | null
  /** Diameters of cylindrical faces (holes and turned diameters), mm, with how many faces have each — STEP only */
  diameters: Array<{ mm: number; faces: number }>
  /** What the numbers are based on (units, approximations) */
  notes: string[]
}

export const MODEL_READABLE = ['.step', '.stp', '.stl']
export const isReadableModel = (file: string) => MODEL_READABLE.includes(path.extname(file).toLowerCase())

const MAX_BYTES = 60 * 1024 * 1024
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d

/** The model file → its geometry, or null for a format that cannot be read (never throws for bad content). */
export async function readModelGeometry(filePath: string): Promise<ModelGeometry | null> {
  if (!isReadableModel(filePath)) return null
  const stat = await fs.promises.stat(filePath).catch(() => null)
  if (!stat || stat.size === 0 || stat.size > MAX_BYTES) return null
  const buf = await fs.promises.readFile(filePath)
  try {
    return path.extname(filePath).toLowerCase() === '.stl' ? readStl(buf) : readStep(buf.toString('latin1'))
  } catch (err) {
    console.warn('[model3d] could not read', path.basename(filePath), (err as Error)?.message)
    return null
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
