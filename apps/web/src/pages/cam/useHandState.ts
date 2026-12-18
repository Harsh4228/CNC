/**
 * Everything the by-hand milling work shares between the steps: the holes and pockets clicked on the model, the operation
 * list (kept in this browser), the work zero and offset, and the code made from them. The Setup step edits the zero, the
 * Operations step the list, the Code step shows the result, and the one 3D view picks for all of them.
 */
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from '@/components/ui/use-toast'
import { camApi, type CamManualOperation, type CamManualProgram, type CamZero, type Point3 } from '@/lib/api'
import { isLevelFace, zeroFromClick } from '@/lib/camZero'
import type { CamSettings } from '@/lib/camSettings'
import { apiMessage } from '@/lib/errors'
import type { FaceSelect } from './ModelViewer'
import type { ZeroPick } from './ZeroPanel'

const storeKey = (revId: string) => `cam-by-hand-${revId}`
const load = (revId: string): CamManualOperation[] => {
  try { return JSON.parse(localStorage.getItem(storeKey(revId)) ?? '[]') as CamManualOperation[] } catch { return [] }
}

export function useHandState(revId: string, settings: CamSettings, onMade: (r: { programs: CamManualProgram[] }) => void) {
  const { data: shape } = useQuery({ queryKey: ['cam-shape', revId], queryFn: () => camApi.shape(revId) })
  const features = shape?.features ?? []
  const [chosen, setChosen] = useState<string[]>([])
  const [ops, setOps] = useState<CamManualOperation[]>(() => load(revId))
  const [offset, setOffset] = useState(54)
  const [conventional, setConventional] = useState(false)
  const [zero, setZero] = useState<CamZero>({})
  const [zeroPick, setZeroPick] = useState<ZeroPick>(null)
  const [pickedPoint, setPickedPoint] = useState<Point3 | null>(null)
  useEffect(() => { try { localStorage.setItem(storeKey(revId), JSON.stringify(ops)) } catch { /* not kept */ } }, [revId, ops])

  const make = useMutation({
    mutationFn: () => camApi.manual(revId, { style: settings.style, mill: { ...settings.mill, workOffset: offset, ...(conventional ? { conventional: true } : {}) }, operations: ops, zero }),
    onSuccess: onMade,
    onError: (e) => toast({ title: 'Could not make the code', description: apiMessage(e), variant: 'destructive' }),
  })
  // Any change makes the code on screen out of date
  const change = (next: CamManualOperation[]) => { setOps(next); make.reset() }
  const changeZero = (z: CamZero) => { setZero(z); make.reset() }
  const changeOffset = (n: number) => { setOffset(n); make.reset() }
  const changeConventional = (v: boolean) => { setConventional(v); make.reset() }
  const toggle = (id: string) => setChosen(c => (c.includes(id) ? c.filter(x => x !== id) : [...c, id]))
  const move = (i: number, by: number) => {
    const next = [...ops]
    next.splice(i + by, 0, ...next.splice(i, 1))
    change(next)
  }

  const usePoint = (side: 'A' | 'B') => {
    if (!shape || !pickedPoint) return
    changeZero({ ...zero, [side]: zeroFromClick(shape.frame, pickedPoint, side, true) })
    toast({ title: `Work zero set on side ${side}`, description: 'X0 Y0 and Z0 at the point you picked.' })
  }

  /** What the one 3D view does with a click: sets the zero while picking one, otherwise chooses the hole or pocket */
  const select: FaceSelect = {
    faces: zeroPick ? [] : features.filter(f => chosen.includes(f.id)).flatMap(f => f.faces),
    onPoint: setPickedPoint,
    onFace: (face, at) => {
      if (zeroPick && shape) {
        const level = isLevelFace(shape.faces[face].kind, shape.faces[face].d, shape.frame)
        changeZero({ ...zero, [zeroPick]: zeroFromClick(shape.frame, at, zeroPick, level) })
        toast({ title: `Work zero set on side ${zeroPick}`, description: level ? 'X0 Y0 at the click, Z0 at that flat face.' : 'X0 Y0 at the click. That face is not flat across the axis, so Z0 stays as it was.' })
        setZeroPick(null)
        return
      }
      const hit = features.find(f => f.faces.includes(face))
      if (hit) toggle(hit.id)
      else toast({ title: 'No hole or pocket on that face' })
    },
  }

  return {
    shape, features, chosen, setChosen, toggle, ops, change, move, offset, changeOffset, conventional, changeConventional,
    zero, changeZero, zeroPick, setZeroPick, pickedPoint, usePoint, make, select,
    picked: features.filter(f => chosen.includes(f.id)),
  }
}
export type HandState = ReturnType<typeof useHandState>
