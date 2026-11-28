// Shows a drawing, a casting drawing or a 3D model inside the page (no new tab): a file just chosen in an upload
// form, or a saved one. PDF and images open as they are; STL / OBJ models in the 3D viewer; other formats
// (STEP, DWG…) cannot be drawn by a browser and are offered as a download.
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { Download, Eye } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'

const ModelViewer = lazy(() => import('./ModelViewer'))

export type ViewSource = { name: string; url?: string | null; file?: File | null }

const kindOf = (name: string) => {
  if (/\.pdf$/i.test(name)) return 'pdf'
  if (/\.(png|jpe?g|gif|webp)$/i.test(name)) return 'image'
  if (/\.(stl|obj)$/i.test(name)) return 'model'
  return 'other'
}

/** The address to show: a local file as a blob URL (freed again when the viewer closes) */
function useViewUrl(src: ViewSource | null) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null)
  const file = src?.file ?? null
  useEffect(() => {
    if (!file) { setBlobUrl(null); return }
    const u = URL.createObjectURL(file)
    setBlobUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [file])
  return file ? blobUrl : src?.url ?? null
}

export function FileViewer({ source, onClose, title }: { source: ViewSource | null; onClose: () => void; title?: string }) {
  const url = useViewUrl(source)
  const name = source?.file?.name ?? source?.name ?? ''
  const kind = kindOf(name)
  return (
    <Modal open={!!source} onOpenChange={o => { if (!o) onClose() }} size="2xl" title={title ?? name} description={title ? name : undefined}
      footer={url ? <a href={url} download={name} target="_blank" rel="noreferrer"><Button variant="outline" size="sm"><Download className="mr-1 h-3.5 w-3.5" />Download</Button></a> : undefined}>
      {!url ? null
        : kind === 'pdf' ? <iframe src={url} title={name} className="h-[70vh] w-full rounded-md border bg-white" />
        : kind === 'image' ? <div className="max-h-[70vh] overflow-auto rounded-md border bg-white p-2"><img src={url} alt={name} className="mx-auto max-w-full" /></div>
        : kind === 'model' ? <Suspense fallback={<p className="py-10 text-center text-sm text-muted-foreground">Opening the 3D viewer…</p>}><ModelViewer url={url} name={name} /></Suspense>
        : (
          <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
            <p className="font-medium text-foreground">{name}</p>
            <p className="mt-1">This file type cannot be shown in the browser. Download it and open it in your CAD software.</p>
            <p className="mt-1 text-xs">Shown here: PDF, PNG, JPG drawings and STL / OBJ 3D models.</p>
          </div>
        )}
    </Modal>
  )
}

/** Small "View" button beside a file box of an upload form: shows the chosen file before it is uploaded */
export function ViewChosenFile({ file, onView }: { file: File | null | undefined; onView: (f: File) => void }) {
  if (!file) return null
  return (
    <button type="button" className="mt-1 inline-flex items-center gap-1 text-xs text-primary hover:underline" onClick={() => onView(file)}>
      <Eye className="h-3.5 w-3.5" />View {file.name}
    </button>
  )
}

/** A saved file as a link that opens it in the viewer */
export function ViewFileLink({ path, url, label, icon, onView }: { path: string; url: string; label: ReactNode; icon?: ReactNode; onView: (s: ViewSource) => void }) {
  return (
    <button type="button" className="inline-flex items-center gap-1 text-primary hover:underline" onClick={() => onView({ name: path.split('/').pop() ?? path, url })}>
      {icon}{label}
    </button>
  )
}
