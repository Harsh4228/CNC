/**
 * Shown where setups, code or times are asked for and the item has no 3D model: they are made from it, so the file
 * is taken right here (onto the primary drawing's current revision) and the caller carries on.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { errorText } from '@/lib/errors'

/** The server's words when there is no model (cam.plan.ts, planning.ts) */
export const isNoModel = (message: string | undefined) => /no 3D model/i.test(message ?? '')

export function NeedsModelBox({ itemId, revId, onUploaded, onWithout }: {
  itemId: string | null | undefined
  /** The revision the model goes on. Left out: the item's primary drawing, current revision */
  revId?: string | null
  onUploaded: () => void
  /** Carry on without a model (an AI estimate), where that is possible */
  onWithout?: () => void
}) {
  const qc = useQueryClient()
  const { data: primary, isLoading } = useQuery({
    queryKey: ['item-drawings', itemId],
    queryFn: () => engineeringApi.getDrawings({ itemId: itemId! }),
    enabled: !revId && !!itemId,
    select: (d: any) => ((Array.isArray(d) ? d : d?.items ?? []) as any[]).find(x => x.isPrimary) ?? null,
  })
  const target: string | null = revId ?? primary?.currentRevisionData?.id ?? null
  const upload = useMutation({
    mutationFn: (file: File) => engineeringApi.uploadRevisionModel(target!, file),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item-drawings'] })
      toast({ title: '3D model attached' })
      onUploaded()
    },
    onError: (e) => toast({ title: '3D model not uploaded', description: errorText(e), variant: 'destructive' }),
  })

  return (
    <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <p className="font-medium">This item has no 3D model yet.</p>
      {target || isLoading
        ? <p>The setups, program code and times are made from the model. Choose it here (STEP or Parasolid .x_t) and the work starts.</p>
        : <p>Attach the item&apos;s drawing first (Drawings tab), then its 3D model (STEP or Parasolid .x_t).</p>}
      {target && (
        <input type="file" accept=".step,.stp,.x_t" aria-label="3D model" disabled={upload.isPending} className="block text-xs"
          onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) upload.mutate(file) }} />
      )}
      {upload.isPending && <p role="status">Uploading the model…</p>}
      {onWithout && (
        <Button variant="outline" size="sm" className="h-7 text-xs" disabled={upload.isPending} onClick={onWithout}>
          Plan without a model (AI estimate, no code)
        </Button>
      )}
    </div>
  )
}
