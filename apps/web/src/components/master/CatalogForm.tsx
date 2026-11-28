// Building blocks of the Tools / Cutting Inserts forms: titled sections and the record's photo.
import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Camera, ImagePlus, Loader2, Trash2, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { cn, getFileUrl } from '@/lib/utils'

export function FormSection({ icon: Icon, title, description, children }: {
  icon: LucideIcon
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <section className="rounded-lg border bg-card">
      <header className="flex items-center gap-3 border-b px-4 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><Icon className="h-4 w-4" /></span>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
      </header>
      <div className="p-4">{children}</div>
    </section>
  )
}

/** Before the record exists there is nothing to attach a photo to. */
export function PhotoAfterSaving({ noun }: { noun: string }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-3 text-sm">
      <Camera className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
      <p><b>Add a photo after saving.</b> Once the {noun} exists you can drop a picture on this page. Operators rely on it during tool changes.</p>
    </div>
  )
}

interface PhotoSectionProps {
  noun: string
  photo?: string | null
  canEdit: boolean
  upload: (file: File) => Promise<unknown>
  remove: () => Promise<unknown>
  /** The list must show the new photo */
  onChanged: () => void
  /** Why the photo matters here */
  description?: string
}

export function PhotoSection({ noun, photo, canEdit, upload, remove, onChanged, description = 'Operators rely on it during tool changes.' }: PhotoSectionProps) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const url = getFileUrl(photo)
  const onError = (err: unknown) => {
    const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
    toast({ title: 'Photo not saved', description: message, variant: 'destructive' })
  }
  const add = useMutation({ mutationFn: upload, onSuccess: onChanged, onError })
  const drop = useMutation({ mutationFn: remove, onSuccess: onChanged, onError })
  const busy = add.isPending || drop.isPending

  return (
    <FormSection icon={Camera} title="Photo" description={description}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <button
          type="button"
          disabled={!canEdit || busy}
          aria-label={`Choose a photo of this ${noun}`}
          onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); if (canEdit) setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            const file = e.dataTransfer.files[0]
            if (canEdit && file) add.mutate(file)
          }}
          className={cn(
            'flex h-36 w-full shrink-0 items-center justify-center overflow-hidden rounded-lg border border-dashed text-muted-foreground transition-colors sm:w-48',
            canEdit && 'cursor-pointer hover:bg-muted/60',
            dragging && 'border-primary bg-primary/5',
          )}
        >
          {busy ? <Loader2 className="h-6 w-6 animate-spin" />
            : url ? <img src={url} alt="" className="h-full w-full object-contain" />
              : <ImagePlus className="h-6 w-6" />}
        </button>
        <div className="space-y-2 text-sm text-muted-foreground">
          <p>{canEdit ? 'Drop a picture on the box, or click it to choose one.' : url ? '' : 'No photo yet.'}</p>
          {canEdit && <p className="text-xs">JPG, PNG or WebP, up to 5 MB.</p>}
          {canEdit && url && (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => drop.mutate()}>
              <Trash2 className="mr-2 h-4 w-4" />Remove photo
            </Button>
          )}
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept=".jpg,.jpeg,.png,.webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) add.mutate(file)
        }}
      />
    </FormSection>
  )
}

/** Small photo for a list row (Tools, Cutting Inserts); the icon when there is no photo or it does not load. */
export function RecordThumb({ photo, icon: Icon }: { photo?: string | null; icon: LucideIcon }) {
  const url = getFileUrl(photo)
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-primary/10 text-primary">
      {url && failed !== url
        ? <img src={url} alt="" className="h-full w-full object-cover" onError={() => setFailed(url)} />
        : <Icon className="h-4 w-4" />}
    </span>
  )
}
