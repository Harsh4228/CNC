// Photos of a record shown big beside its fields: the chosen photo large, the others as thumbnails below. With edit
// rights: add (button or drop pictures on the big box), make one the main photo (lists show it), remove one.
// Used for items, tools, cutting inserts and vendors (RecordPhotoPanel / ItemPhotoPanel adapt their data).
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, ImagePlus, Loader2, Maximize2, Star, Trash2 } from 'lucide-react'
import { ImageLightbox, PhotoThumb, PreviewImage, type LightboxImage } from '@/components/shared/ImageLightbox'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { toast } from '@/components/ui/use-toast'
import { masterApi, type PhotoEntity, type RecordPhoto } from '@/lib/api'
import { errorText } from '@/lib/errors'
import { cn, getFileUrl } from '@/lib/utils'

export interface PanelPhoto { id: string; filePath: string; name: string; isMain: boolean }

const ACCEPT = '.jpg,.jpeg,.png,.webp'
const isImage = (f: File) => /\.(jpe?g|png|webp)$/i.test(f.name)
const MAX_BYTES = 10 * 1024 * 1024 // same limit as the API (recordPhotos.ts PHOTO_MAX_BYTES)
/** A saved photo's address, or a picture chosen before the record is saved (blob: address on this page) */
const photoSrc = (filePath: string) => (filePath.startsWith('blob:') ? filePath : getFileUrl(filePath))

export function PhotoPanel({ title = 'Photos', photos, isLoading, canEdit, onAdd, onSetMain, onRemove, className }: {
  title?: string
  photos: PanelPhoto[]
  isLoading?: boolean
  canEdit: boolean
  onAdd: (files: File[]) => Promise<unknown>
  onSetMain: (id: string) => Promise<unknown>
  onRemove: (id: string) => Promise<unknown>
  className?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  // The viewer on the page (index into `photos`), opened by a click on the big picture
  const [viewing, setViewing] = useState<number | null>(null)
  const shown = photos.find(p => p.id === selectedId) ?? photos.find(p => p.isMain) ?? photos[0]
  // A removed / replaced photo: fall back to the main one
  useEffect(() => { if (selectedId && !photos.some(p => p.id === selectedId)) setSelectedId(null) }, [photos, selectedId])
  useEffect(() => setConfirmRemove(false), [shown?.id])

  const fail = (what: string) => (e: unknown) => toast({ title: what, description: errorText(e), variant: 'destructive' })
  const add = useMutation({
    mutationFn: onAdd,
    onSuccess: (_r, files) => toast({ title: files.length === 1 ? 'Photo added' : `${files.length} photos added` }),
    onError: fail('Could not add the photo'),
  })
  const main = useMutation({ mutationFn: onSetMain, onSuccess: () => toast({ title: 'Main photo set' }), onError: fail('Could not set the main photo') })
  const remove = useMutation({
    mutationFn: onRemove,
    onSuccess: () => { setSelectedId(null); setConfirmRemove(false); toast({ title: 'Photo removed' }) },
    onError: fail('Could not remove the photo'),
  })
  const busy = add.isPending || main.isPending || remove.isPending
  const addFiles = (list: FileList | File[] | null | undefined) => {
    const pictures = [...(list ?? [])].filter(isImage)
    if (list && [...list].length && !pictures.length) toast({ title: 'Use JPG, PNG or WebP pictures', variant: 'destructive' })
    const tooBig = pictures.filter(f => f.size > MAX_BYTES)
    if (tooBig.length) toast({ title: `${tooBig.map(f => f.name).join(', ')}: too big — use pictures under 10 MB`, variant: 'destructive' })
    const files = pictures.filter(f => f.size <= MAX_BYTES)
    if (files.length) add.mutate(files)
  }
  const url = shown ? photoSrc(shown.filePath) ?? undefined : undefined
  const lightboxImages: LightboxImage[] = photos.flatMap(p => {
    const u = photoSrc(p.filePath)
    return u ? [{ id: p.id, url: u, name: p.name, isMain: p.isMain }] : []
  })

  return (
    <Card className={className}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><Camera className="h-4 w-4" />{title}
          {photos.length > 0 && <span className="text-xs font-normal text-muted-foreground">{photos.length}</span>}
        </CardTitle>
        {canEdit && (
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
            {add.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <ImagePlus className="mr-1.5 h-4 w-4" />}Add photos
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {/* The big picture (drop pictures here to add them) */}
        <div
          onDragOver={(e) => { if (canEdit) { e.preventDefault(); setDragging(true) } }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { if (!canEdit) return; e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files) }}
          className={cn('group relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-lg border bg-muted/40',
            dragging && 'border-2 border-dashed border-primary bg-primary/5')}>
          {isLoading ? <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            : url ? (
              <>
                {/* The whole picture is shown (never cropped); a failed file says so and can be tried again */}
                {/* The picture itself opens the viewer (the corner mark only hints at it) */}
                <PreviewImage src={url} alt={shown!.name}
                  onOpen={() => setViewing(Math.max(0, lightboxImages.findIndex(p => p.id === shown!.id)))} />
                {shown!.isMain && (
                  <span className="pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-2xs font-medium text-white">
                    <Star className="h-3 w-3 fill-yellow-400 text-yellow-400" />Main
                  </span>
                )}
                <span className="pointer-events-none absolute right-2 top-2 rounded bg-black/60 p-1.5 text-white opacity-80 group-hover:opacity-100">
                  <Maximize2 className="h-3.5 w-3.5" />
                </span>
              </>
            ) : canEdit ? (
              <button type="button" onClick={() => input.current?.click()} disabled={busy}
                className="flex h-full w-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground hover:bg-muted/60">
                <ImagePlus className="h-8 w-8" />
                <span>Drop pictures here, or click to choose</span>
                <span className="text-xs">JPG, PNG or WebP · up to 10 MB each</span>
              </button>
            ) : (
              <span className="flex flex-col items-center gap-2 text-sm text-muted-foreground"><Camera className="h-8 w-8 opacity-40" />No photo yet</span>
            )}
        </div>

        {/* Actions on the photo shown */}
        {canEdit && shown && (
          <div className="flex flex-wrap items-center gap-2">
            {!shown.isMain && (
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => main.mutate(shown.id)}>
                <Star className="mr-1.5 h-3.5 w-3.5" />Make main
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => setConfirmRemove(true)}>
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />Remove
            </Button>
          </div>
        )}

        {/* All photos */}
        {photos.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {photos.map((p) => (
              <button key={p.id} type="button" onClick={() => setSelectedId(p.id)} title={p.isMain ? `${p.name} (main)` : p.name}
                aria-label={`Show ${p.name}`} aria-pressed={p.id === shown?.id}
                className={cn('relative h-16 w-16 shrink-0 overflow-hidden rounded-md border-2 bg-muted/40', p.id === shown?.id ? 'border-primary' : 'border-transparent hover:border-muted-foreground/40')}>
                <PhotoThumb src={photoSrc(p.filePath) ?? ''} alt="" />
                {p.isMain && <Star className="absolute right-0.5 top-0.5 h-3.5 w-3.5 fill-yellow-400 text-yellow-500" />}
              </button>
            ))}
          </div>
        )}
        <input ref={input} type="file" accept={ACCEPT} multiple className="hidden"
          onChange={(e) => { const files = e.target.files; addFiles(files ? [...files] : []); e.target.value = '' }} />
        <ImageLightbox images={lightboxImages} index={viewing} onIndexChange={setViewing} onClose={() => setViewing(null)} />
        {/* Remove: one centred question with the picture; Enter or one click removes it, Esc keeps it */}
        <ConfirmDialog open={confirmRemove && !!shown} onOpenChange={setConfirmRemove} focusConfirm
          title="Remove this photo?" description={`${shown?.name ?? 'This photo'} is removed from this record and from every list that shows it.`}
          confirmLabel="Remove" cancelLabel="Keep" isLoading={remove.isPending}
          onConfirm={() => { if (shown) remove.mutate(shown.id) }}>
          {url && <div className="h-40 overflow-hidden rounded-md border bg-muted/40"><PhotoThumb src={url} alt="" /></div>}
        </ConfirmDialog>
      </CardContent>
    </Card>
  )
}

/** Photos of a tool, cutting insert or vendor */
export function RecordPhotoPanel({ entity, id, canEdit, title, className, onChanged }: {
  entity: PhotoEntity; id: string; canEdit: boolean; title?: string; className?: string
  /** After a change, e.g. to re-read the record (tools / inserts show the main photo in their lists) */
  onChanged?: () => void
}) {
  const qc = useQueryClient()
  const key = ['record-photos', entity, id]
  const { data = [], isLoading } = useQuery<RecordPhoto[]>({ queryKey: key, queryFn: () => masterApi.getRecordPhotos(entity, id) })
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key })
    void qc.invalidateQueries({ queryKey: [entity === 'tool' ? 'tools' : entity === 'insert' ? 'cutting-inserts' : entity === 'gauge' ? 'gauges' : 'vendors'] })
    onChanged?.()
  }
  const photos = data.map(p => ({ id: p.id, filePath: p.filePath, name: p.fileName ?? 'Photo', isMain: p.isMain }))
  return (
    <PhotoPanel title={title} photos={photos} isLoading={isLoading} canEdit={canEdit} className={className}
      onAdd={async (files) => { try { for (const f of files) await masterApi.addRecordPhoto(entity, id, f) } finally { refresh() } }}
      onSetMain={async (photoId) => { await masterApi.setMainRecordPhoto(entity, id, photoId); refresh() }}
      onRemove={async (photoId) => { await masterApi.deleteRecordPhoto(entity, id, photoId); refresh() }} />
  )
}

/**
 * Photos chosen while a new tool / insert is being created: shown, made main or removed like saved ones, kept on
 * this page only, and uploaded once the record exists (`uploadTo` right after it is created).
 */
export function usePendingPhotos() {
  const [items, setItems] = useState<(PanelPhoto & { file: File })[]>([])
  // Free the pictures' page addresses when the form closes
  const latest = useRef(items)
  latest.current = items
  useEffect(() => () => { for (const p of latest.current) URL.revokeObjectURL(p.filePath) }, [])
  const panelProps = {
    photos: items,
    onAdd: async (files: File[]) => {
      setItems(prev => [...prev, ...files.map((file, i) => ({
        id: `new-${Date.now()}-${i}-${file.name}`, file, filePath: URL.createObjectURL(file), name: file.name, isMain: prev.length === 0 && i === 0,
      }))])
    },
    onSetMain: async (id: string) => setItems(prev => prev.map(p => ({ ...p, isMain: p.id === id }))),
    onRemove: async (id: string) => setItems(prev => {
      const gone = prev.find(p => p.id === id)
      if (gone) URL.revokeObjectURL(gone.filePath)
      const rest = prev.filter(p => p.id !== id)
      return rest.length && !rest.some(p => p.isMain) ? rest.map((p, i) => ({ ...p, isMain: i === 0 })) : rest
    }),
  }
  /** Uploads every chosen photo to the new record and sets the main one; returns how many failed */
  const uploadTo = async (entity: PhotoEntity, id: string) => {
    let failed = 0
    for (const p of items) {
      try {
        const saved = await masterApi.addRecordPhoto(entity, id, p.file) as { id?: string } | undefined
        if (p.isMain && saved?.id && items.length > 1) await masterApi.setMainRecordPhoto(entity, id, saved.id)
      } catch { failed++ }
    }
    return failed
  }
  return { count: items.length, panelProps, uploadTo }
}
