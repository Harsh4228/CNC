// How a feature's form asks the modeller to pick edges or faces in the 3D view (see CadModeller and CadView).
import { createContext } from 'react'
import type { PickWhat } from '@/lib/cad/cadFields'

export interface PickApi {
  /** The dotted path (in the feature) of the field being picked now, or null */
  active: string | null
  /** False for the first feature: there is no solid before it to pick on */
  can: boolean
  start: (path: string, what: PickWhat) => void
  stop: () => void
  /** The datum planes before this feature, for its sketch's plane choice */
  datums: { id: string; label: string }[]
}

export const PickCtx = createContext<PickApi | null>(null)
