// 3D work beyond 2.5D: tilted planes (3+2 axis) and roughing by Z-level. Both only read the model and make code;
// nothing is stored. The model comes from the same reader as the other CAM screens.
import * as fs from 'fs'
import { AppError } from '@/middleware/errorHandler'
import { partWithEdits, readModel } from './cam.service'
import { resolveStock, stockBoxForSide, type ResolvedStock } from './modelEdits'
import { tiltedPlanes } from './indexed'
import { type Mesh, meshSolid, readStlMesh } from './mesh'
import { type MachFrame, type RoughSettings, roughing } from './surface'
import { type FinishSettings, finishing } from './surface.finish'
import { StockMap } from './surface.rest'
import type { V } from './step'
import type { FinishingInput, RestInput, RoughingInput, TiltedInput } from './surface.validation'

/** The most triangles one roughing job takes: bigger models would hold the server too long */
const MAX_TRIANGLES = 300_000

/**
 * The part's machining frame with its top and bottom taken from the triangles too: the file reader sees a free-form face only
 * by its outline, so the top of a bulging free-form surface would be missed.
 */
export function frameOfMesh(part: { frame: { o: V; d: V; u: V; v: V }; zMin: number; zMax: number }, mesh: Mesh): MachFrame {
  let lo = part.zMin, hi = part.zMax
  const { o, d } = part.frame
  for (let i = 0; i < mesh.tris.length; i += 3) {
    const h = (mesh.tris[i] - o[0]) * d[0] + (mesh.tris[i + 1] - o[1]) * d[1] + (mesh.tris[i + 2] - o[2]) * d[2]
    if (h < lo) lo = h
    if (h > hi) hi = h
  }
  return { ...part.frame, zMin: lo, zMax: hi }
}

const roughSettings = (input: RoughingInput): RoughSettings => ({
  ...input, tool: { ...input.tool },
})

function checkSize(mesh: Mesh) {
  if (mesh.tris.length / 9 > MAX_TRIANGLES) throw new AppError(`This model has ${Math.round(mesh.tris.length / 9)} triangles. The limit is ${MAX_TRIANGLES}: reduce the mesh (coarser export) and try again.`, 422)
}

/** Tilted work planes of the model, with their angles, features and code. Changes nothing. */
export async function tiltedForModel(revId: string, input: TiltedInput) {
  const { model, solid, explain } = await readModel(revId)
  const { part } = await partWithEdits(revId, solid, explain)
  return explain(() => tiltedPlanes(solid, part, input, model.drawingNo))
}

/** The model's closed mesh and its machining frame, or a plain refusal (free-form faces that cannot be cut into triangles, too big) */
async function meshOfModel(revId: string) {
  const { model, solid, explain } = await readModel(revId)
  if (solid.freeform) {
    throw new AppError(`This model has ${solid.freeform} free-form face(s), which the file reader does not read (only B-spline / NURBS surfaces are read; surfaces of revolution, extrusion, offset and swept surfaces are not). 3D work needs a model made of planes, cylinders, cones, spheres, tori and B-spline surfaces, or an STL of the part.`, 422)
  }
  const { part, base, edits } = await partWithEdits(revId, solid, explain)
  const { mesh, skipped, refusals } = meshSolid(solid)
  if (skipped) throw new AppError(`${skipped} face(s) of this model could not be turned into triangles, so the work cannot be proven clear of the part. Nothing is made.${refusals.length ? ` Free-form faces: ${refusals.join('; ')}.` : ''}`, 422)
  checkSize(mesh)
  // The stock drawn in the model editor, when there is one: the roughing grid and its notes use it instead of the part's box
  return { model, mesh, frame: frameOfMesh(part, mesh), explain, stock: resolveStock(edits.stock, base) }
}

/** The rough settings with the edited stock's box for the side being cut */
const withStock = (s: RoughSettings, stock: ResolvedStock | null): RoughSettings => (stock ? { ...s, stockBox: stockBoxForSide(stock, s.side) } : s)

/** 3D roughing of the model by Z-level, from the end A (or B) of its main axis. Changes nothing. */
export async function roughingForModel(revId: string, input: RoughingInput) {
  const { model, mesh, frame, explain, stock } = await meshOfModel(revId)
  return explain(() => withoutCuts(roughing(mesh, frame, model.drawingNo, withStock(roughSettings(input), stock))))
}

/** 3D finishing of the model (Z level for steep parts, scallop raster for shallow ones). Changes nothing. */
export async function finishingForModel(revId: string, input: FinishingInput) {
  const { model, mesh, frame, explain } = await meshOfModel(revId)
  return explain(() => finishResult(mesh, frame, model.drawingNo, input))
}

/** Rest roughing of the model: the first cutter, then the second only where stock remains. Changes nothing. */
export async function restForModel(revId: string, input: RestInput) {
  const { model, mesh, frame, explain, stock } = await meshOfModel(revId)
  return explain(() => restResult(mesh, frame, model.drawingNo, input, stock))
}

/** The cutting passes (for rest roughing) are long and not needed by the screen */
function withoutCuts<T extends { cuts: unknown; stock: unknown }>(r: T) {
  const { cuts: _cuts, stock: _stock, ...rest } = r
  return rest
}

const finishSettings = (input: FinishingInput): FinishSettings => ({ ...input, tool: { ...input.tool } })

/** Finishing without the drawing of the paths (they are long): the code, the numbers and the notes */
function finishResult(mesh: Mesh, frame: MachFrame, name: string, input: FinishingInput) {
  const { paths, ...rest } = finishing(mesh, frame, name, finishSettings(input))
  return { ...rest, pathCount: paths.length }
}

function restResult(mesh: Mesh, frame: MachFrame, name: string, input: RestInput, stock: ResolvedStock | null = null) {
  const first = roughing(mesh, frame, name, withStock(roughSettings(input.first), stock))
  const map = StockMap.after(first, input.first.tool.dia)
  const second = roughing(mesh, frame, name, withStock(roughSettings(input.second), stock), map)
  return {
    code: second.code, minutes: second.minutes, levels: second.levels, passes: second.passes, cutLength: second.cutLength,
    notes: [
      `Rest roughing: only the stock that the first cutter (Ø${input.first.tool.dia}, ${first.passes} passes, ${first.cutLength} mm of cutting) left. This cutter skips ${second.rest?.skipped ?? 0} mm of path where nothing remains and cuts ${second.rest?.kept ?? 0} mm. The first cutter's own program is made by "3D roughing" with the same settings.`,
      ...second.notes,
    ],
    checked: second.checked, floorZ: second.floorZ, rest: second.rest ?? { kept: 0, skipped: 0 },
    first: { passes: first.passes, cutLength: first.cutLength, minutes: first.minutes },
  }
}

/** Roughing an STL file that was just uploaded (it is read, used and deleted) */
export async function roughingFromStl(file: string, name: string, input: RoughingInput) {
  try {
    const mesh = await fs.promises.readFile(file).then((buf) => {
      try { return readStlMesh(buf) } catch (err) { throw new AppError((err as Error).message, 422) }
    })
    checkSize(mesh)
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    for (let i = 0; i < mesh.tris.length; i += 3) {
      minX = Math.min(minX, mesh.tris[i]); maxX = Math.max(maxX, mesh.tris[i])
      minY = Math.min(minY, mesh.tris[i + 1]); maxY = Math.max(maxY, mesh.tris[i + 1])
      minZ = Math.min(minZ, mesh.tris[i + 2]); maxZ = Math.max(maxZ, mesh.tris[i + 2])
    }
    const frame: MachFrame = { o: [(minX + maxX) / 2, (minY + maxY) / 2, 0], d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], zMin: minZ, zMax: maxZ }
    try { return withoutCuts(roughing(mesh, frame, name, roughSettings(input))) } catch (err) { throw new AppError((err as Error).message, 422) }
  } finally {
    await fs.promises.unlink(file).catch(() => { /* already gone */ })
  }
}

/** An uploaded STL: read, used, deleted. `work` gets the mesh and its frame. */
async function withStl<T>(file: string, work: (mesh: Mesh, frame: MachFrame) => T): Promise<T> {
  try {
    const mesh = await fs.promises.readFile(file).then((buf) => {
      try { return readStlMesh(buf) } catch (err) { throw new AppError((err as Error).message, 422) }
    })
    checkSize(mesh)
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    for (let i = 0; i < mesh.tris.length; i += 3) {
      minX = Math.min(minX, mesh.tris[i]); maxX = Math.max(maxX, mesh.tris[i])
      minY = Math.min(minY, mesh.tris[i + 1]); maxY = Math.max(maxY, mesh.tris[i + 1])
      minZ = Math.min(minZ, mesh.tris[i + 2]); maxZ = Math.max(maxZ, mesh.tris[i + 2])
    }
    const frame: MachFrame = { o: [(minX + maxX) / 2, (minY + maxY) / 2, 0], d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], zMin: minZ, zMax: maxZ }
    try { return work(mesh, frame) } catch (err) { throw new AppError((err as Error).message, 422) }
  } finally {
    await fs.promises.unlink(file).catch(() => { /* already gone */ })
  }
}

export const finishingFromStl = (file: string, name: string, input: FinishingInput) => withStl(file, (mesh, frame) => finishResult(mesh, frame, name, input))
export const restFromStl = (file: string, name: string, input: RestInput) => withStl(file, (mesh, frame) => restResult(mesh, frame, name, input))
