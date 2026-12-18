/**
 * Pick a tool from the CAM tool library instead of typing a diameter. Used by the By-hand screen:
 *   <ToolPicker kinds={['DRILL']} materialGroup="P" holeMm={8.5} depthMm={20} onPick={t => set({ dia: Number(t.diameterMm) })} />
 * onPick gets the library tool and the speed / feed suggestion (null when no material group is given).
 */
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react'
import { camToolApi, type CamLibraryTool, type CamMaterialGroup, type CamToolKind, type CamToolSuggestion } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

interface Props {
  kinds: CamToolKind[]
  materialGroup?: CamMaterialGroup
  /** The hole or pocket width the tool has to suit, and the deepest cut, in mm: used for the checks */
  featureMm?: number
  featureKind?: 'HOLE' | 'POCKET'
  depthMm?: number
  onPick: (tool: CamLibraryTool | null, suggestion: CamToolSuggestion | null) => void
}

const ICON = { ok: CheckCircle2, warn: AlertTriangle, error: XCircle } as const
const TONE = { ok: 'text-green-700', warn: 'text-amber-700', error: 'text-red-700' } as const

export function ToolPicker({ kinds, materialGroup, featureMm, featureKind, depthMm, onPick }: Props) {
  const [id, setId] = useState('')
  const list = useQuery({ queryKey: ['cam-tool-library', 'pick', kinds.join(',')], queryFn: () => camToolApi.list({ kinds: kinds.join(',') }) })
  const tool = list.data?.find(t => t.id === id) ?? null
  const hint = useQuery({
    queryKey: ['cam-tool-suggest', id, materialGroup, featureMm, featureKind, depthMm],
    queryFn: () => camToolApi.suggest(id, { materialGroup: materialGroup!, featureMm, featureKind, deepestCutMm: depthMm }),
    enabled: !!id && !!materialGroup,
  })

  useEffect(() => { onPick(tool, hint.data ?? null) /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [tool?.id, hint.data])

  if (list.error) return <p role="alert" className="text-sm text-red-700">{apiMessage(list.error)} <button type="button" className="underline" onClick={() => { void list.refetch() }}>Try again</button></p>
  return (
    <div className="space-y-1">
      <select aria-label="Tool from the library" className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={id} onChange={e => setId(e.target.value)} disabled={list.isLoading}>
        <option value="">{list.isLoading ? 'Loading tools...' : 'Type the size myself'}</option>
        {list.data?.map(t => <option key={t.id} value={t.id}>{t.code} {t.name}{t.diameterMm ? ` - ${Number(t.diameterMm)} mm` : ''}</option>)}
      </select>
      {list.data?.length === 0 && <p className="text-xs text-muted-foreground">No library tools of this type yet. Add them in CAM tool library.</p>}
      {tool && hint.data && (
        <div className="rounded-md border p-2 text-xs space-y-1">
          <p className="font-medium">
            {hint.data.rpm ? `${hint.data.rpm} rpm` : 'No speed'}
            {hint.data.feedMmPerMin ? `, feed ${hint.data.feedMmPerMin} mm/min` : hint.data.feedPerRevMm ? `, feed ${hint.data.feedPerRevMm} mm/rev` : ''}
          </p>
          {hint.data.checks.map((c, i) => {
            const Icon = ICON[c.level]
            return <p key={i} className={`flex gap-1 ${TONE[c.level]}`}><Icon className="h-4 w-4 shrink-0" aria-hidden />{c.text}</p>
          })}
        </div>
      )}
    </div>
  )
}
