import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Eye, FileText, Image as ImageIcon, Loader2, Trash2, Upload, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { cn, getFileUrl } from '@/lib/utils'
import type { RoutingFileKind, RoutingOperation } from '@/types'

const HINT = 'PDF, JPG or PNG · drop a file here'

function FileRow({ stepId, kind, title, hint, icon: Icon, path, readOnly, onChanged }: {
  stepId?: string
  kind: RoutingFileKind
  title: string
  hint: string
  icon: LucideIcon
  path?: string | null
  readOnly: boolean
  onChanged: (path: string | null) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const url = getFileUrl(path)
  const onError = (err: unknown) => {
    const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
    toast({ title: `${title} not saved`, description: message, variant: 'destructive' })
  }
  const add = useMutation({
    mutationFn: (file: File) => masterApi.uploadRoutingFile(stepId!, kind, file),
    onSuccess: (r: { path: string }) => onChanged(r.path),
    onError,
  })
  const drop = useMutation({
    mutationFn: () => masterApi.removeRoutingFile(stepId!, kind),
    onSuccess: () => onChanged(null),
    onError,
  })
  const busy = add.isPending || drop.isPending
  const canEdit = !readOnly && !!stepId

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); if (canEdit) setDragging(true) }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        const file = e.dataTransfer.files[0]
        if (canEdit && file) add.mutate(file)
      }}
      className={cn('flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-3 transition-colors', dragging && 'border-primary bg-primary/5')}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted"><Icon className="h-4 w-4" /></span>
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{url ? 'File added' : hint}</p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {url && (
          <Button asChild type="button" size="sm" variant="outline">
            <a href={url} target="_blank" rel="noreferrer"><Eye className="mr-2 h-4 w-4" />Open</a>
          </Button>
        )}
        {canEdit && url && (
          <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={`Remove ${title}`} onClick={() => drop.mutate()}>
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
        {!readOnly && (
          <Button type="button" size="sm" disabled={busy || !stepId} onClick={() => input.current?.click()}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}{url ? 'Replace' : 'Upload'}
          </Button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png"
        className="hidden"
        aria-label={`${title} file`}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) add.mutate(file)
        }}
      />
    </div>
  )
}

export function StepFilesTab({ op, partDrawingNo, readOnly, onChanged }: {
  op: RoutingOperation
  /** The part's own drawing, used when this operation has none */
  partDrawingNo?: string | null
  readOnly: boolean
  onChanged: (field: 'drawingFile' | 'setupSheetFile' | 'fixturePhotoFile', path: string | null) => void
}) {
  const stepId = op.id || undefined
  return (
    <div className="space-y-3">
      <FileRow
        stepId={stepId} kind="drawing" title="Drawing" icon={FileText} path={op.drawingFile} readOnly={readOnly}
        hint={partDrawingNo ? `Uses the part's drawing ${partDrawingNo}. Add one here only if this operation needs its own.` : 'The part has no drawing yet. Add it on the part overview, or one for this operation here.'}
        onChanged={(p) => onChanged('drawingFile', p)}
      />
      <FileRow stepId={stepId} kind="setup-sheet" title="Setup sheet" icon={FileText} path={op.setupSheetFile} readOnly={readOnly} hint={HINT} onChanged={(p) => onChanged('setupSheetFile', p)} />
      <FileRow stepId={stepId} kind="fixture-photo" title="Fixture / clamping photo" icon={ImageIcon} path={op.fixturePhotoFile} readOnly={readOnly} hint={HINT} onChanged={(p) => onChanged('fixturePhotoFile', p)} />
      <p className="text-xs text-muted-foreground">
        {!stepId && !readOnly ? 'Save this new operation first, then add its files. ' : ''}The operator sees these on the tablet when the job runs.
      </p>
    </div>
  )
}
