/// <reference lib="webworker" />
// The geometry kernel in a Web Worker: the 22 MB engine loads here, only when the modeller is opened, and a heavy
// rebuild never freezes the screen. Messages in: { id, type: 'build', doc } | { id, type: 'step' }.
import opencascade from 'replicad-opencascadejs'
import wasmUrl from 'replicad-opencascadejs/wasm?url'
import type { Shape3D } from 'replicad'
import type { CadDoc } from './cadDoc'
import { buildDoc, initKernel, meshOf, stepBlob, type BuiltFeature } from './cadBuild'

export type CadRequest = { id: number; type: 'build'; doc: CadDoc } | { id: number; type: 'step' }
export type CadReply =
  | { id: number; type: 'built'; features: BuiltFeature[]; volume: number; bounds: { min: number[]; max: number[] } | null; mesh: { vertices: Float32Array; normals: Float32Array; triangles: Uint32Array } | null }
  | { id: number; type: 'step'; data: ArrayBuffer }
  | { id: number; type: 'error'; message: string }

let last: Shape3D | null = null
const ready = initKernel(() => (opencascade as unknown as (o: object) => Promise<unknown>)({ locateFile: () => wasmUrl }))

self.onmessage = async (e: MessageEvent<CadRequest>) => {
  const req = e.data
  try {
    await ready
    if (req.type === 'build') {
      const built = buildDoc(req.doc)
      last = built.shape
      const m = built.shape ? meshOf(built.shape) : null
      const reply: CadReply = {
        id: req.id, type: 'built', features: built.features, volume: built.volume, bounds: built.bounds,
        mesh: m && { vertices: new Float32Array(m.vertices), normals: new Float32Array(m.normals), triangles: new Uint32Array(m.triangles) },
      }
      ;(self as unknown as Worker).postMessage(reply, m ? [reply.mesh!.vertices.buffer, reply.mesh!.normals.buffer, reply.mesh!.triangles.buffer] : [])
    } else {
      if (!last) throw new Error('There is no solid to export yet.')
      const data = await stepBlob(last).arrayBuffer()
      ;(self as unknown as Worker).postMessage({ id: req.id, type: 'step', data } satisfies CadReply, [data])
    }
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ id: req.id, type: 'error', message: err instanceof Error ? err.message : 'The modeller stopped. Reload the page.' } satisfies CadReply)
  }
}
