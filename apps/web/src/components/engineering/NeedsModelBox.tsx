/**
 * Shown where setups, code or times are asked for and the item has no 3D model: they are made from it, so the file
 * is taken right here (onto the primary drawing's current revision) and the caller carries on.
 */
import { useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { errorText } from '@/lib/errors'
import { CAM_MODEL_ACCEPT, CAM_MODEL_FILE as MODEL_FILE, CAM_MODEL_WORDS, modelUploadToast } from '@/lib/modelFiles'

/** The server's words when there is no model (cam.plan.ts, planning.ts) */
export const isNoModel = (message: string | undefined) => /no 3D model/i.test(message ?? '')

/** True once the item's drawings are loaded and none of them has a 3D model: ask before the work fails */
export function useMissingModel(itemId: string) {
  const { data } = useQuery({
    queryKey: ['item-drawings', itemId],
    queryFn: () => engineeringApi.getDrawings({ itemId }),
    select: (d: any) => !((Array.isArray(d) ? d : d?.items ?? []) as any[]).some(x =>
      [x.currentRevisionData?.modelFilePath, x.currentRevisionData?.filePath].some(p => !!p && MODEL_FILE.test(p))),
  })
  return data === true
}

export function NeedsModelBox({ itemId, revId, onUploaded, onWithout }: {
  itemId: string | null | undefined
  /** The revision the model goes on. Left out: the item's primary drawing, current revision */
  revId?: string | null
  onUploaded: () => void
  /** Carry on without a model (an AI estimate), where that is possible */
  onWithout?: () => void
}) {
  const qc = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const { data: primary, isLoading } = useQuery({
    queryKey: ['item-drawings', itemId],
    queryFn: () => engineeringApi.getDrawings({ itemId: itemId! }),
    enabled: !revId && !!itemId,
    select: (d: any) => ((Array.isArray(d) ? d : d?.items ?? []) as any[]).find(x => x.isPrimary) ?? null,
  })
  const target: string | null = revId ?? primary?.currentRevisionData?.id ?? null
  const upload = useMutation({
    mutationFn: (file: File) => engineeringApi.uploadRevisionModel(target!, file),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ['item-drawings'] })
      const said = modelUploadToast(result)
      toast(said)
      if (!said.variant) onUploaded()
    },
    onError: (e) => toast({ title: '3D model not uploaded', description: errorText(e), variant: 'destructive' }),
  })

  return (
    <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <p className="font-semibold">One file is missing: the 3D model of this part</p>
      <p>The machine setups, program code and times are worked out from the 3D model. A PDF drawing is not enough for this.</p>
      {target || isLoading
        ? (
          <ol className="list-decimal space-y-0.5 pl-5">
            <li>Press <b>Upload 3D model</b> and choose the file: {CAM_MODEL_WORDS}.</li>
            <li>Creo, Inventor or CATIA? Save it as STEP first. No file? Ask your customer or designer for the &quot;STEP file&quot; of this part.</li>
          </ol>
        )
        : <p>First add the item&apos;s drawing (Drawings tab). Then you can upload its 3D model here.</p>}
      <div className="flex flex-wrap items-center gap-2">
        {target && (
          <>
            <input ref={input} type="file" accept={CAM_MODEL_ACCEPT} aria-label="3D model" className="hidden"
              onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) upload.mutate(file) }} />
            <Button type="button" size="sm" className="h-8" disabled={upload.isPending} onClick={() => input.current?.click()}>
              <Upload className="mr-1 h-3.5 w-3.5" />{upload.isPending ? 'Uploading…' : 'Upload 3D model'}
            </Button>
          </>
        )}
        {onWithout && (
          <Button type="button" variant="outline" size="sm" className="h-8 text-xs" disabled={upload.isPending} onClick={onWithout}>
            Continue without it (rough AI estimate, no program code)
          </Button>
        )}
      </div>
    </div>
  )
}
