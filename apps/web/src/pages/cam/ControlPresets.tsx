/** Optional one-click presets for the lathe's live tool, C axis and part catcher M-codes, from published builder lists.
 * They are examples, never the truth about your machine: the text says so and nothing is applied until you press the button. */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { camFixtureApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { presetPatch, type PresetPatch } from '@/lib/controlPresets'

const SELECT = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm sm:max-w-md'
const CONFIDENCE: Record<string, string> = { high: 'checked in the maker\'s manual', medium: 'from a published list, fairly sure', low: 'seen only in a short extract: check it' }

export function ControlPresets({ onApply }: { onApply: (patch: PresetPatch) => void }) {
  const ref = useQuery({ queryKey: ['cam-reference'], queryFn: camFixtureApi.reference, staleTime: 3_600_000 })
  const [id, setId] = useState('')
  const examples = ref.data?.builderExamples ?? []
  const ex = examples.find(e => e.id === id)
  const patch = ex ? presetPatch(ex) : null
  const src = ex ? ref.data?.sources.find(s => s.id === ex.source) : undefined
  return (
    <div className="space-y-2 rounded-md border border-dashed p-3 text-sm">
      <p className="font-medium">Start from a well-known lathe (optional)</p>
      <p className="text-xs text-muted-foreground">Builder default, confirm on your machine. These are codes from published lists; every machine and option can differ.</p>
      <select className={SELECT} value={id} onChange={e => setId(e.target.value)} aria-label="Builder example">
        <option value="">{ref.isLoading ? 'Loading...' : 'Pick a lathe maker'}</option>
        {examples.map(e => <option key={e.id} value={e.id}>{e.builder}</option>)}
      </select>
      {ref.error && <p role="alert" className="text-xs text-red-700">{apiMessage(ref.error)}</p>}
      {ex && patch && (
        <div className="space-y-1">
          <p>{ex.scope}. {CONFIDENCE[ex.confidence]}.</p>
          {patch.filled.length
            ? <p>Fills: {patch.filled.map(f => `${f.label} ${f.code}`).join(', ')}.</p>
            : <p>This list gave no code for these boxes, so nothing would be filled.</p>}
          {ex.note && <p className="text-xs text-muted-foreground">{ex.note}</p>}
          {ex.other.length > 0 && <p className="text-xs text-muted-foreground">Also in the list: {ex.other.map(o => `${o.code} ${o.meaning}`).join('; ')}.</p>}
          {src && <p className="text-xs text-muted-foreground">Source: {src.maker}, {src.title}.{src.url ? <> <a className="underline" href={src.url} target="_blank" rel="noreferrer noopener">Open page</a></> : null}</p>}
          <Button type="button" size="sm" variant="outline" disabled={!patch.filled.length} onClick={() => onApply(patch)}>Use these codes</Button>
        </div>
      )}
      {ref.data && ref.data.buildersNotFound.length > 0 && (
        <p className="text-xs text-muted-foreground">No public M-code list was found for: {ref.data.buildersNotFound.join(', ')}. Enter those from your machine&apos;s manual.</p>
      )}
    </div>
  )
}
