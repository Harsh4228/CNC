import { useRef } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Eye, Loader2, Trash2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { storesApi } from '@/lib/api'
import { getFileUrl } from '@/lib/utils'

/** The optional test certificate of a lot: open it, or (stores) add, replace or remove it. */
export function LotCertificate({ kind, lotId, path, lotNo, invalidate }: {
  kind: 'material' | 'item'
  lotId: string
  path?: string | null
  lotNo: string
  /** The list to refresh */
  invalidate: string
}) {
  const qc = useQueryClient()
  const canEdit = usePermissions().can('stores.edit')
  const input = useRef<HTMLInputElement>(null)
  const url = getFileUrl(path)
  const refresh = () => qc.invalidateQueries({ queryKey: [invalidate] })
  const onError = (err: unknown) => {
    const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
    toast({ title: 'Certificate not saved', description: message, variant: 'destructive' })
  }
  const add = useMutation({ mutationFn: (file: File) => storesApi.uploadLotCertificate(kind, lotId, file), onSuccess: refresh, onError })
  const drop = useMutation({ mutationFn: () => storesApi.removeLotCertificate(kind, lotId), onSuccess: refresh, onError })
  const busy = add.isPending || drop.isPending

  if (!canEdit && !url) return <span className="text-xs text-muted-foreground">—</span>
  return (
    <div className="flex items-center gap-1">
      {url && (
        <Button asChild type="button" variant="ghost" size="icon" className="h-7 w-7" title="Open the certificate">
          <a href={url} target="_blank" rel="noreferrer" aria-label={`Open the certificate of ${lotNo}`}><Eye className="h-3.5 w-3.5" /></a>
        </Button>
      )}
      {canEdit && (
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7" disabled={busy} title={url ? 'Replace the certificate' : 'Add a certificate (PDF, JPG or PNG)'} aria-label={`${url ? 'Replace' : 'Add'} the certificate of ${lotNo}`} onClick={() => input.current?.click()}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
        </Button>
      )}
      {canEdit && url && (
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-destructive" disabled={busy} title="Remove the certificate" aria-label={`Remove the certificate of ${lotNo}`} onClick={() => drop.mutate()}>
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      )}
      <input
        ref={input}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png"
        className="hidden"
        aria-label={`Certificate file of ${lotNo}`}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) add.mutate(file)
        }}
      />
    </div>
  )
}
