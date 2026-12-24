// Photos of an item: the image files among its documents (Drawings tab → Other documents), shown as pictures.
// One of them is the MAIN photo (lists, beside the name); without a main one the newest is shown.
// A thumbnail beside the item's name — and in the items list — opens the gallery; with edit rights photos are
// added, removed and made main right there.
import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, ExternalLink, ImageOff, ImagePlus, Star, Trash2 } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { PhotoThumb, PreviewImage } from '@/components/shared/ImageLightbox'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { getFileUrl } from '@/lib/utils'
import { errorText } from '@/lib/errors'
import { PhotoPanel } from '@/components/shared/PhotoPanel'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'

export type ItemPhoto = { id: string; name: string; filePath: string; fileName: string | null; isMain?: boolean }

export const isImageFile = (path: string | null | undefined) => /\.(jpe?g|png|webp|gif)$/i.test(path ?? '')

/** The item's photos, main first (same query as the documents list, so both stay in step) */
export function useItemPhotos(itemId: string | undefined) {
  const { data = [], isLoading } = useQuery<ItemPhoto[]>({
    queryKey: ['item-documents', itemId],
    queryFn: () => masterApi.getItemDocuments(itemId!),
    enabled: !!itemId,
    staleTime: 60_000,
  })
  return { photos: data.filter(d => isImageFile(d.filePath)), isLoading }
}

/** After any photo change: the item's documents and the items list (its photo column) */
const usePhotoRefresh = (itemId: string) => {
  const qc = useQueryClient()
  return () => {
    qc.invalidateQueries({ queryKey: ['item-documents', itemId] })
    qc.invalidateQueries({ queryKey: ['items'] })
  }
}

/** Uploads photos as documents of the item, one after another */
async function uploadItemPhotos(itemId: string, files: File[]) {
  for (const file of files) {
    const fd = new FormData()
    fd.append('name', `Photo – ${file.name.replace(/\.[^.]+$/, '')}`.slice(0, 255))
    fd.append('file', file)
    await masterApi.addItemDocument(itemId, fd)
  }
  return files.length
}

function useAddPhotos(itemId: string) {
  const refresh = usePhotoRefresh(itemId)
  return useMutation({
    mutationFn: (files: File[]) => uploadItemPhotos(itemId, files),
    onSuccess: (n) => { refresh(); toast({ title: n === 1 ? 'Photo added' : `${n} photos added` }) },
    onError: (e) => toast({ title: 'Could not add the photo', description: errorText(e), variant: 'destructive' }),
  })
}

export function AddPhotosButton({ itemId, size = 'sm' }: { itemId: string; size?: 'sm' | 'default' }) {
  const input = useRef<HTMLInputElement>(null)
  const add = useAddPhotos(itemId)
  return (
    <>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden"
        onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) add.mutate(files) }} />
      <Button type="button" size={size} variant="outline" disabled={add.isPending} onClick={() => input.current?.click()}>
        <ImagePlus className="mr-1 h-3.5 w-3.5" />{add.isPending ? 'Uploading…' : 'Add photos'}
      </Button>
    </>
  )
}

/**
 * All photos of the item large, one at a time with a strip to pick from. With `canEdit`: add photos, make the
 * shown one the main photo, remove it.
 */
export function ItemPhotoGallery({ itemId, open, onOpenChange, canEdit, title = 'Photos of the part' }: {
  itemId: string; open: boolean; onOpenChange: (v: boolean) => void; canEdit?: boolean; title?: string
}) {
  const { photos, isLoading } = useItemPhotos(open ? itemId : undefined)
  const [index, setIndex] = useState(0)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const refresh = usePhotoRefresh(itemId)
  const shown = photos[Math.min(index, Math.max(photos.length - 1, 0))]

  const makeMain = useMutation({
    mutationFn: (docId: string) => masterApi.setMainItemPhoto(itemId, docId),
    onSuccess: () => { refresh(); setIndex(0); toast({ title: 'Main photo set' }) },
    onError: (e) => toast({ title: 'Could not set the main photo', description: errorText(e), variant: 'destructive' }),
  })
  const remove = useMutation({
    mutationFn: (docId: string) => masterApi.deleteItemDocument(itemId, docId),
    onSuccess: () => { refresh(); setIndex(0); setConfirmRemove(false); toast({ title: 'Photo removed' }) },
    onError: (e) => toast({ title: 'Could not remove the photo', description: errorText(e), variant: 'destructive' }),
  })
  // Main = marked main, else the first shown (newest)
  const isMain = (p: ItemPhoto, i: number) => !!p.isMain || (i === 0 && !photos.some(x => x.isMain))

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={title} size="xl"
      footer={canEdit ? <AddPhotosButton itemId={itemId} /> : undefined}>
      {shown ? (
        <div className="space-y-3">
          {/* The whole picture, fitted (never cropped); a file that cannot load says so and can be tried again */}
          <div className="h-[55vh] w-full overflow-hidden rounded-md border bg-muted/40">
            <PreviewImage src={getFileUrl(shown.filePath) ?? ''} alt={shown.name} />
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
            <span className="text-muted-foreground">{shown.name}</span>
            <a href={getFileUrl(shown.filePath) ?? undefined} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
              <ExternalLink className="h-3 w-3" />Open full size
            </a>
            {isMain(shown, photos.indexOf(shown)) && <Badge variant="success" className="text-2xs"><Star className="mr-1 h-3 w-3" />Main photo</Badge>}
            {canEdit && !isMain(shown, photos.indexOf(shown)) && (
              <Button size="sm" variant="outline" className="h-7" disabled={makeMain.isPending} onClick={() => makeMain.mutate(shown.id)}>
                <Star className="mr-1 h-3.5 w-3.5" />Make main photo
              </Button>
            )}
            {canEdit && (
              <Button size="sm" variant="outline" className="h-7 text-destructive" disabled={remove.isPending}
                onClick={() => setConfirmRemove(true)}>
                <Trash2 className="mr-1 h-3.5 w-3.5" />Remove
              </Button>
            )}
          </div>
          {photos.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {photos.map((p, i) => (
                <button key={p.id} type="button" onClick={() => setIndex(i)} title={isMain(p, i) ? `${p.name} (main)` : p.name}
                  className={`relative h-16 w-16 shrink-0 overflow-hidden rounded border-2 bg-muted/40 ${p.id === shown.id ? 'border-primary' : 'border-transparent'}`}>
                  <PhotoThumb src={getFileUrl(p.filePath) ?? ''} alt={p.name} />
                  {isMain(p, i) && <Star className="absolute right-0.5 top-0.5 h-3.5 w-3.5 fill-yellow-400 text-yellow-500" />}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {isLoading ? 'Loading photos…' : `No photos yet.${canEdit ? ' Add one with the button below.' : ''}`}
        </p>
      )}
      <ConfirmDialog open={confirmRemove && !!shown} onOpenChange={setConfirmRemove} focusConfirm
        title="Remove this photo?" description={`${shown?.name ?? 'This photo'} is removed from the part and from every list that shows it.`}
        confirmLabel="Remove" cancelLabel="Keep" isLoading={remove.isPending}
        onConfirm={() => { if (shown) remove.mutate(shown.id) }}>
        {shown && <div className="h-40 overflow-hidden rounded-md border bg-muted/40"><PhotoThumb src={getFileUrl(shown.filePath) ?? ''} alt="" /></div>}
      </ConfirmDialog>
    </Modal>
  )
}

/** The item's main photo beside its name; opens the gallery. Without photos: a camera button to add some (edit rights). */
export function ItemPhotoThumb({ itemId, canAdd, size = 40 }: { itemId: string; canAdd?: boolean; size?: number }) {
  const { photos } = useItemPhotos(itemId)
  const [open, setOpen] = useState(false)
  if (!photos.length && !canAdd) return null
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} style={{ width: size, height: size }}
        title={photos.length ? `${photos.length} photo${photos.length === 1 ? '' : 's'} — click to see` : 'Add photos of the part'}
        className="flex shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted text-muted-foreground hover:ring-2 hover:ring-primary/40">
        {photos.length
          ? <img src={getFileUrl(photos[0].filePath) ?? undefined} alt="Part photo" className="h-full w-full object-cover" />
          : <Camera className="h-4 w-4" />}
      </button>
      <ItemPhotoGallery itemId={itemId} open={open} onOpenChange={setOpen} canEdit={canAdd} />
    </>
  )
}

/** Items list: the main photo from the list row; a click opens the gallery to look at (no editing here) */
export function ItemPhotoCell({ itemId, photoPath, photoCount, itemName }: { itemId: string; photoPath?: string | null; photoCount?: number; itemName?: string }) {
  const [open, setOpen] = useState(false)
  if (!photoPath) {
    return (
      <span className="flex h-10 w-10 items-center justify-center rounded-md border bg-muted text-muted-foreground">
        <ImageOff className="h-4 w-4 opacity-40" />
      </span>
    )
  }
  // The span keeps clicks (also those inside the gallery, which React passes up) from opening the row
  return (
    <span onClick={e => e.stopPropagation()} className="inline-flex">
      <button type="button" onClick={() => setOpen(true)}
        title={photoCount && photoCount > 1 ? `${photoCount} photos — click to see` : 'Click to see'}
        className="relative h-10 w-10 overflow-hidden rounded-md border hover:ring-2 hover:ring-primary/40">
        <img src={getFileUrl(photoPath) ?? undefined} alt="" className="h-full w-full object-cover" loading="lazy" />
        {photoCount && photoCount > 1 ? (
          <span className="absolute bottom-0 right-0 rounded-tl bg-black/60 px-1 text-[10px] leading-tight text-white">{photoCount}</span>
        ) : null}
      </button>
      {open && <ItemPhotoGallery itemId={itemId} open={open} onOpenChange={setOpen} title={itemName ? `Photos — ${itemName}` : undefined} />}
    </span>
  )
}

/** The item's photos, large, beside its details (Details tab) */
export function ItemPhotoPanel({ itemId, canEdit, className }: { itemId: string; canEdit: boolean; className?: string }) {
  const { photos, isLoading } = useItemPhotos(itemId)
  const refresh = usePhotoRefresh(itemId)
  // Main = marked main, else the newest (first)
  const anyMain = photos.some(p => p.isMain)
  const panelPhotos = photos.map((p, i) => ({ id: p.id, filePath: p.filePath, name: p.name, isMain: !!p.isMain || (!anyMain && i === 0) }))
  return (
    <PhotoPanel title="Photos of the part" photos={panelPhotos} isLoading={isLoading} canEdit={canEdit} className={className}
      onAdd={async (files) => { try { await uploadItemPhotos(itemId, files) } finally { refresh() } }}
      onSetMain={async (docId) => { await masterApi.setMainItemPhoto(itemId, docId); refresh() }}
      onRemove={async (docId) => { await masterApi.deleteItemDocument(itemId, docId); refresh() }} />
  )
}
