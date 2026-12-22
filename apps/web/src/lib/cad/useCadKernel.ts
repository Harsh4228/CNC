// The modeller's link to its worker. `build` sends the document (an older request that is still running is simply
// ignored when a newer one answers), `makeStep` asks for the STEP file of the last build, `views` for its drawing views.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CadDoc } from './cadDoc'
import type { RawView } from './cadDrawing'
import type { CadReply, CadRequest } from './cadWorker'

export type CadResult = Extract<CadReply, { type: 'built' }>

export function useCadKernel() {
  const worker = useRef<Worker | null>(null)
  const next = useRef(1)
  const waiting = useRef(new Map<number, { resolve: (r: CadReply) => void }>())
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    const w = new Worker(new URL('./cadWorker.ts', import.meta.url), { type: 'module' })
    worker.current = w
    w.onmessage = (e: MessageEvent<CadReply>) => {
      const p = waiting.current.get(e.data.id)
      waiting.current.delete(e.data.id)
      p?.resolve(e.data)
    }
    w.onerror = () => { setFailed('The 3D engine could not start. Reload the page, or try another browser.'); setLoading(false) }
    return () => { w.terminate(); worker.current = null; waiting.current.clear() }
  }, [])

  const send = useCallback((req: DistributiveOmit<CadRequest, 'id'>) => new Promise<CadReply>((resolve) => {
    const id = next.current++
    waiting.current.set(id, { resolve })
    worker.current?.postMessage({ ...req, id })
  }), [])

  const build = useCallback(async (doc: CadDoc): Promise<CadResult | null> => {
    const r = await send({ type: 'build', doc })
    setLoading(false)
    if (r.type === 'error') { setFailed(r.message); return null }
    setFailed(null)
    return r.type === 'built' ? r : null
  }, [send])

  const makeStep = useCallback(async (): Promise<Blob> => {
    const r = await send({ type: 'step' })
    if (r.type === 'error') throw new Error(r.message)
    if (r.type !== 'step') throw new Error('The modeller gave no file.')
    return new Blob([r.data], { type: 'application/step' })
  }, [send])

  /** The projected views of the last build, for a drawing sheet */
  const views = useCallback(async (angle: 'FIRST' | 'THIRD'): Promise<RawView[]> => {
    const r = await send({ type: 'views', angle })
    if (r.type === 'error') throw new Error(r.message)
    if (r.type !== 'views') throw new Error('The modeller gave no views.')
    return r.views
  }, [send])

  return { build, makeStep, views, loading, failed }
}

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never
