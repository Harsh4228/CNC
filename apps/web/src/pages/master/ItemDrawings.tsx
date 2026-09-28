/**
 * All drawings of an item (e.g. casting drawing + machining drawing), one at a time.
 * Each drawing has its own revisions, dimension sheet and the routings planned from it.
 */
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { FileImage, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { engineeringApi } from '@/lib/api'
import { DrawingExtractionPanel, DrawingUploadCard, UploadForm, type DrawingRow } from './DrawingExtractionPanel'

export function ItemDrawings({ itemId, onOpenRouting }: { itemId: string; onOpenRouting: () => void }) {
  const [params, setParams] = useSearchParams()
  const [adding, setAdding] = useState(false)

  const { data: drawings = [], isLoading } = useQuery({
    queryKey: ['item-drawings', itemId],
    queryFn: () => engineeringApi.getDrawings({ itemId, pageSize: 100 }),
    select: (d: any) => (Array.isArray(d) ? d : d?.items ?? []) as DrawingRow[],
  })

  const selectDrawing = (id: string) => {
    const next = new URLSearchParams(params)
    next.set('drawing', id)
    setParams(next, { replace: true })
  }
  const selected = drawings.find(d => d.id === params.get('drawing')) ?? drawings[0]

  if (isLoading) return <p className="py-6 text-center text-sm text-muted-foreground">Loading drawings…</p>
  if (!drawings.length) return <DrawingUploadCard itemId={itemId} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {drawings.map(d => (
          <button
            key={d.id}
            type="button"
            onClick={() => { selectDrawing(d.id); setAdding(false) }}
            className={`flex items-center gap-2 rounded-md border px-3 py-1.5 text-left text-sm transition-colors ${d.id === selected?.id ? 'border-primary bg-primary/10' : 'hover:bg-muted/50'}`}
          >
            <FileImage className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span>
              <span className="font-mono font-semibold">{d.drawingNo ?? 'Drawing'}</span>
              {d.isPrimary && <span className="ml-1 text-amber-500" title="Primary drawing">★</span>}
              {d.currentRevision && <span className="ml-1 text-xs text-muted-foreground">Rev {d.currentRevision}</span>}
              {d.title && <span className="block max-w-[260px] truncate text-xs text-muted-foreground">{d.title}</span>}
            </span>
          </button>
        ))}
        <Button variant="outline" size="sm" onClick={() => setAdding(v => !v)}>
          <Plus className="mr-1 h-3.5 w-3.5" />Add drawing
        </Button>
      </div>

      {adding && (
        <UploadForm
          itemId={itemId}
          newDrawing
          title="Add another drawing to this item (e.g. casting drawing, machining drawing, sub-part)"
          defaultRevision="A"
          onCancel={() => setAdding(false)}
          onDone={(res) => { setAdding(false); if (res?.drawing?.id) selectDrawing(res.drawing.id) }}
        />
      )}

      {selected && <DrawingExtractionPanel key={selected.id} drawing={selected} onRoutingCreated={onOpenRouting} />}
    </div>
  )
}
