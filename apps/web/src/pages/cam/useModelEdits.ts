// The saved model edits of one revision (stock, added features, fixtures) and the one way to change them.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from '@/components/ui/use-toast'
import { camApi, type CamEditsDoc, type Point3 } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

/** What the 3D view should do with the next click on the model (null: measure as usual) */
export interface Placer { hint: string; onPoint: (p: Point3) => void }
export type SetPlacer = (p: Placer | null) => void

/** The saved document of a revision and the one way to change it */
export function useModelEdits(revId: string) {
  const qc = useQueryClient()
  const query = useQuery({ queryKey: ['cam-edits', revId], queryFn: () => camApi.edits(revId) })
  const save = useMutation({
    mutationFn: (doc: CamEditsDoc) => camApi.saveEdits(revId, doc),
    onSuccess: (d) => {
      qc.setQueryData(['cam-edits', revId], d)
      // The 3D view and the hole / pocket lists are read again, so an added hole is there to pick
      void qc.invalidateQueries({ queryKey: ['cam-shape', revId] })
    },
    onError: e => toast({ title: 'Could not save the model edits', description: apiMessage(e), variant: 'destructive' }),
  })
  const doc: CamEditsDoc | null = query.data ? { stock: query.data.stock, features: query.data.features, fixtures: query.data.fixtures } : null
  return { query, data: query.data, doc, save, busy: save.isPending }
}
export type ModelEdits = ReturnType<typeof useModelEdits>
