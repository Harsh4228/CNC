// 3D work beyond 2.5D: tilted planes (3+2 axis) and roughing by Z-level. Both only read the model and make code;
// nothing is stored. The model comes from the same reader as the other CAM screens.
import * as fs from 'fs'
import { AppError } from '@/middleware/errorHandler'
import { readModel } from './cam.service'
import { findFeatures } from './features'
import { tiltedPlanes } from './indexed'
import { type Mesh, meshSolid, readStlMesh } from './mesh'
import { type MachFrame, type RoughSettings, roughing } from './surface'
import type { RoughingInput, TiltedInput } from './surface.validation'

/** The most triangles one roughing job takes: bigger models would hold the server too long */
const MAX_TRIANGLES = 300_000

const roughSettings = (input: RoughingInput): RoughSettings => ({
  ...input, tool: { ...input.tool },
})

function checkSize(mesh: Mesh) {
  if (mesh.tris.length / 9 > MAX_TRIANGLES) throw new AppError(`This model has ${Math.round(mesh.tris.length / 9)} triangles. The limit is ${MAX_TRIANGLES}: reduce the mesh (coarser export) and try again.`, 422)
}

/** Tilted work planes of the model, with their angles, features and code. Changes nothing. */
export async function tiltedForModel(revId: string, input: TiltedInput) {
  const { model, solid, explain } = await readModel(revId)
  const part = explain(() => findFeatures(solid))
  return explain(() => tiltedPlanes(solid, part, input, model.drawingNo))
}

/** 3D roughing of the model by Z-level, from the end A (or B) of its main axis. Changes nothing. */
export async function roughingForModel(revId: string, input: RoughingInput) {
  const { model, solid, explain } = await readModel(revId)
  if (solid.freeform) {
    throw new AppError(`This model has ${solid.freeform} free-form face(s), which the file reader does not read. Rough 3D surfaces need a model made of planes, cylinders, cones, spheres and tori, or an STL of the part (Roughing from an STL).`, 422)
  }
  const part = explain(() => findFeatures(solid))
  const { mesh, skipped } = meshSolid(solid)
  if (skipped) throw new AppError(`${skipped} face(s) of this model could not be turned into triangles, so the roughing cannot be proven clear of the part. Nothing is made.`, 422)
  checkSize(mesh)
  const frame: MachFrame = { ...part.frame, zMin: part.zMin, zMax: part.zMax }
  return explain(() => roughing(mesh, frame, model.drawingNo, roughSettings(input)))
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
    try { return roughing(mesh, frame, name, roughSettings(input)) } catch (err) { throw new AppError((err as Error).message, 422) }
  } finally {
    await fs.promises.unlink(file).catch(() => { /* already gone */ })
  }
}
