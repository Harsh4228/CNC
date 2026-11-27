// Photos of an item: the image files among its documents (Drawings tab → Other documents), shown as pictures.
// A small thumbnail beside the item's name opens them all large; with edit rights photos are added right there.
import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, ImagePlus } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { getFileUrl } from '@/lib/utils'
import { errorText } from '@/lib/errors'

export type ItemPhoto = { id: string; name: string; filePath: string; fileName: string | null }

export const isImageFile = (path: string | null | undefined) => /\.(jpe?g|png|webp|gif)$/i.test(path ?? '')

/** The item's photos (same query as the documents list, so both stay in step) */
export function useItemPhotos(itemId: string | undefined) {
  const { data = [] } = useQuery<ItemPhoto[]>({
    queryKey: ['item-documents', itemId],
    queryFn: () => masterApi.getItemDocuments(itemId!),
    enabled: !!itemId,
    staleTime: 60_000,
  })
  return data.filter(d => isImageFile(d.filePath))
}

/** Upload one or more photos as documents of the item */
function useAddPhotos(itemId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) {
        const fd = new FormData()
        fd.append('name', `Photo – ${file.name.replace(/\.[^.]+$/, '')}`.slice(0, 255))
        fd.append('file', file)
        await masterApi.addItemDocument(itemId, fd)
      }
      return files.length
    },
    onSuccess: (n) => {
      qc.invalidateQueries({ queryKey: ['item-documents', itemId] })
      toast({ title: n === 1 ? 'Photo added' : `${n} photos added` })
    },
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

/** All photos large, one at a time with a strip to pick from */
export function ItemPhotoGallery({ itemId, photos, open, onOpenChange, canAdd }: {
  itemId: string; photos: ItemPhoto[]; open: boolean; onOpenChange: (v: boolean) => void; canAdd?: boolean
}) {
  const [index, setIndex] = useState(0)
  const shown = photos[Math.min(index, Math.max(photos.length - 1, 0))]
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Photos of the part" size="xl"
      footer={canAdd ? <AddPhotosButton itemId={itemId} /> : undefined}>
      {shown ? (
        <div className="space-y-3">
          <a href={getFileUrl(shown.filePath) ?? undefined} target="_blank" rel="noreferrer" title="Open full size">
            <img src={getFileUrl(shown.filePath) ?? undefined} alt={shown.name} className="mx-auto max-h-[60vh] w-auto rounded-md border object-contain" />
          </a>
          <p className="text-center text-xs text-muted-foreground">{shown.name}</p>
          {photos.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {photos.map((p, i) => (
                <button key={p.id} type="button" onClick={() => setIndex(i)}
                  className={`h-16 w-16 shrink-0 overflow-hidden rounded border-2 ${i === index ? 'border-primary' : 'border-transparent'}`}>
                  <img src={getFileUrl(p.filePath) ?? undefined} alt={p.name} className="h-full w-full object-cover" loading="lazy" />
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">No photos yet.{canAdd ? ' Add one with the button below.' : ''}</p>
      )}
    </Modal>
  )
}

/** The item's first photo beside its name; opens the gallery. Without photos: a camera button to add some (edit rights). */
export function ItemPhotoThumb({ itemId, canAdd, size = 40 }: { itemId: string; canAdd?: boolean; size?: number }) {
  const photos = useItemPhotos(itemId)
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
      <ItemPhotoGallery itemId={itemId} photos={photos} open={open} onOpenChange={setOpen} canAdd={canAdd} />
    </>
  )
}
