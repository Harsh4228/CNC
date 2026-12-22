// Pictures shown properly: fitted whole inside a box (never cropped, never a broken-picture icon), with a clear
// message and a "Try again" when a file cannot be loaded, and an in-page viewer (no new browser tab) to step through
// the photos of a record with the arrow keys.
import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink, ImageOff, Loader2, RefreshCw, Star } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { renewSession } from '@/lib/session'
import { needsServerRetry, retryUrl } from '@/lib/retryUrl'
import { cn } from '@/lib/utils'

export interface LightboxImage { id: string; url: string; name: string; isMain?: boolean }

function PreviewImageInner({ src, alt, className, onOpen }: { src: string; alt: string; className?: string; onOpen?: () => void }) {
  const [state, setState] = useState<'loading' | 'ok' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)

  // A file link that stops working is usually an expired sign-in for files: renew it first, then ask again
  const tryAgain = async () => {
    setBusy(true)
    if (needsServerRetry(src)) {
      try { await renewSession({ force: true }) } catch { /* the sign-in screen appears if the session has ended */ }
    }
    setAttempt(a => a + 1)
    setState('loading')
    setBusy(false)
  }

  return (
    <div className={cn('relative flex h-full w-full items-center justify-center', className)}>
      {state === 'loading' && <Loader2 className="absolute h-6 w-6 animate-spin text-muted-foreground" />}
      {state === 'failed' ? (
        <div className="flex flex-col items-center gap-2 px-4 text-center text-sm text-muted-foreground">
          <ImageOff className="h-8 w-8 opacity-50" />
          <p>This picture could not be loaded.</p>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={tryAgain}>
            <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', busy && 'animate-spin')} />Try again
          </Button>
        </div>
      ) : (
        (() => {
          const img = (
            <img src={retryUrl(src, attempt)} alt={alt} onLoad={() => setState('ok')} onError={() => setState('failed')}
              className={cn('h-full w-full object-contain transition-opacity', state === 'ok' ? 'opacity-100' : 'opacity-0')} />
          )
          // `onOpen`: the picture itself is the button for "see it large" (only while it is shown, so the retry button above stays reachable)
          return onOpen && state === 'ok'
            ? <button type="button" onClick={onOpen} aria-label={`View ${alt} large`} title="Click to see it large" className="h-full w-full cursor-zoom-in">{img}</button>
            : img
        })()
      )}
    </div>
  )
}

/**
 * A picture fitted whole into the box around it (the parent decides the size), with loading and failed states.
 * With `onOpen` a click on the picture opens it large.
 */
export function PreviewImage({ src, alt, className, onOpen }: { src: string; alt: string; className?: string; onOpen?: () => void }) {
  // A new address starts a fresh load
  return <PreviewImageInner key={src} src={src} alt={alt} className={className} onOpen={onOpen} />
}

/** A small picture (tile / strip): fitted whole; a file that cannot be loaded shows a quiet placeholder, not a broken icon */
export function PhotoThumb({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [src])
  return failed ? (
    <span className={cn('flex h-full w-full items-center justify-center text-muted-foreground', className)} title="This picture could not be loaded">
      <ImageOff className="h-5 w-5 opacity-50" />
    </span>
  ) : (
    <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} className={cn('h-full w-full object-contain', className)} />
  )
}

/** The photos of a record in a viewer on the page: one large, arrows / ← → to step, a strip to pick from */
export function ImageLightbox({ images, index, onIndexChange, onClose }: {
  images: LightboxImage[]
  /** The photo shown; null = closed */
  index: number | null
  onIndexChange: (i: number) => void
  onClose: () => void
}) {
  const open = index !== null && images.length > 0
  const i = index !== null && open ? Math.min(Math.max(index, 0), images.length - 1) : 0
  const shown = images[i]
  const many = images.length > 1
  const go = useCallback((step: number) => onIndexChange((i + step + images.length) % images.length), [i, images.length, onIndexChange])

  useEffect(() => {
    if (!open || !many) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'ArrowRight') go(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, many, go])

  return (
    <Modal open={open} onOpenChange={o => { if (!o) onClose() }} size="xl"
      title={shown?.name ?? 'Photo'} description={many ? `Photo ${i + 1} of ${images.length}` : undefined}
      footer={shown ? (
        <a href={shown.url} target="_blank" rel="noreferrer">
          <Button type="button" variant="outline" size="sm"><ExternalLink className="mr-1 h-3.5 w-3.5" />Open full size</Button>
        </a>
      ) : undefined}>
      {shown && (
        <div className="space-y-3">
          <div className="relative h-[58vh] w-full overflow-hidden rounded-md border bg-muted/40">
            <PreviewImage src={shown.url} alt={shown.name} />
            {shown.isMain && (
              <span className="pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-2xs font-medium text-white">
                <Star className="h-3 w-3 fill-yellow-400 text-yellow-400" />Main
              </span>
            )}
            {many && (
              <>
                <button type="button" aria-label="Previous photo" onClick={() => go(-1)}
                  className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/55 p-2 text-white hover:bg-black/75">
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button type="button" aria-label="Next photo" onClick={() => go(1)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/55 p-2 text-white hover:bg-black/75">
                  <ChevronRight className="h-5 w-5" />
                </button>
              </>
            )}
          </div>
          {many && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {images.map((p, n) => (
                <button key={p.id} type="button" onClick={() => onIndexChange(n)} aria-label={`Show ${p.name}`} aria-pressed={n === i}
                  title={p.isMain ? `${p.name} (main)` : p.name}
                  className={cn('relative h-16 w-16 shrink-0 overflow-hidden rounded-md border-2 bg-muted/40', n === i ? 'border-primary' : 'border-transparent hover:border-muted-foreground/40')}>
                  <PhotoThumb src={p.url} alt="" />
                  {p.isMain && <Star className="absolute right-0.5 top-0.5 h-3.5 w-3.5 fill-yellow-400 text-yellow-500" />}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
