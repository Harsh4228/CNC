/**
 * "Make it" tab of the item: where the part stands on the way from 3D model to release, in the order a part is
 * really prepared. A process strip (one step each, one clear button on the step to do next), the machining steps
 * with their program state, and a small card with the 3D model, material and warnings. All from one read-only call
 * (GET /master/items/:id/manufacturing); every button opens the screen where that work is done.
 */
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Lock, CircleDashed, ArrowRight, Box, TriangleAlert } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { NeedsModelBox } from '@/components/engineering/NeedsModelBox'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'

type Status = 'done' | 'active' | 'missing' | 'blocked'
type Key = 'model' | 'drawing' | 'routing' | 'setups' | 'programs' | 'simulation' | 'proveout' | 'release'
interface Op {
  id: string; sequence: number; name: string; machine: string | null; setupTimeMin: number | null; cycleTimeMin: number | null
  programId: string | null; versionId: string | null; version: number | null; state: 'NONE' | 'DRAFT' | 'PROVEN' | 'RELEASED'
  setupCount: number; setupApproved: boolean; simulation: 'PASS' | 'FAIL' | null; instructionReleased: boolean
}
interface Manufacturing {
  steps: { key: Key; label: string; status: Status; detail: string }[]
  warnings: string[]
  ops: Op[]
  model: { revisionId: string | null; hasModel: boolean; hasDrawing: boolean }
  material: { spec: string | null; stockWeightKg: number | null; finishWeightKg: number | null; startFrom: string | null }
}

const STATE_LABEL: Record<Op['state'], string> = { NONE: 'No program', DRAFT: 'Draft', PROVEN: 'Proven', RELEASED: 'Released' }
const minutes = (v: number | null) => (v == null || !v ? '—' : `${Math.round(v * 10) / 10} min`)

const versionUrl = (o: Op, tab: string) => `/engineering/nc-programs/${o.programId}/versions/${o.versionId}?tab=${tab}`
const newProgramUrl = (itemId: string, o: Op) => `/engineering/nc-programs/new?itemId=${itemId}&step=${o.id}`

export function ItemManufacturing({ itemId, onOpenTab }: { itemId: string; onOpenTab: (tab: string) => void }) {
  const qc = useQueryClient()
  const perms = usePermissions()
  const canCam = perms.can('cam.view')
  const canEng = perms.can('engineering.view')
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['item-manufacturing', itemId],
    queryFn: () => api.get<Manufacturing>(`/master/items/${itemId}/manufacturing`).then(r => r.data),
  })

  if (isLoading) return <p className="py-10 text-center text-sm text-muted-foreground">Loading…</p>
  if (error || !data) {
    return (
      <div className="py-10 text-center text-sm text-muted-foreground">
        Could not load the manufacturing steps. <button className="underline" onClick={() => { void refetch() }}>Try again</button>
      </div>
    )
  }

  const { steps, ops, model, warnings, material } = data
  const camUrl = canCam && model.hasModel && model.revisionId ? `/cam/${model.revisionId}` : null
  const firstOp = (pick: (o: Op) => boolean) => ops.find(pick)
  const covered = (o: Op) => o.instructionReleased

  // What the button of each step does: where the work is done. null = nothing to press (the card below handles it)
  const actionOf = (key: Key, status: Status): { label: string; to?: string; tab?: string } | null => {
    if (status === 'blocked') return null
    const opNeeding = (has: (o: Op) => boolean) => firstOp(o => !has(o) && !covered(o))
    switch (key) {
      case 'model': return status === 'done' && camUrl ? { label: 'Open in CAM', to: camUrl } : null
      case 'drawing': return { label: status === 'done' ? 'View drawing' : 'Check drawing', tab: status === 'done' ? 'drawings' : 'dimensions' }
      case 'routing': return { label: status === 'done' ? 'View plan' : status === 'missing' ? 'Plan operations' : 'Review plan', tab: 'routing' }
      case 'setups': {
        const o = opNeeding(x => x.setupCount > 0 && x.setupApproved)
        if (!o) return { label: 'View setups', tab: 'routing' }
        return o.programId && canEng ? { label: 'Plan setups', to: versionUrl(o, 'plan') } : { label: 'Plan setups', tab: 'routing' }
      }
      case 'programs': {
        const o = opNeeding(x => x.state !== 'NONE')
        if (!o) return { label: 'View programs', tab: 'nc-programs' }
        return camUrl ? { label: 'Program in CAM', to: camUrl } : canEng ? { label: 'Add program', to: newProgramUrl(itemId, o) } : null
      }
      case 'simulation': {
        const o = opNeeding(x => x.simulation === 'PASS')
        const target = o ?? ops.find(x => x.programId)
        return target?.programId && canEng ? { label: o ? 'Simulate' : 'View simulation', to: versionUrl(target, 'simulate') } : null
      }
      case 'proveout': {
        const o = opNeeding(x => x.state === 'PROVEN' || x.state === 'RELEASED')
        const target = o ?? ops.find(x => x.programId)
        return target?.programId && canEng ? { label: o ? 'Prove-out' : 'View', to: versionUrl(target, 'sheets') } : null
      }
      case 'release': return { label: status === 'done' ? 'View' : 'Release item', tab: 'details' }
    }
  }

  // The one highlighted button: the first step that is still to do
  const current = steps.find(s => s.status === 'active' || s.status === 'missing')?.key

  return (
    <div className="space-y-6">
      {/* ── Process strip ── */}
      <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
        {steps.map((s, i) => {
          const action = actionOf(s.key, s.status)
          const isCurrent = s.key === current
          return (
            <li key={s.key} className={cn('flex flex-col gap-2 rounded-lg border bg-card p-3', isCurrent && 'border-primary/50 ring-1 ring-primary/20')}>
              <div className="flex items-center gap-2">
                <span className={cn(
                  'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                  s.status === 'done' ? 'bg-emerald-600 text-white' : isCurrent ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                )}>
                  {s.status === 'done' ? <Check className="h-3.5 w-3.5" /> : s.status === 'blocked' ? <Lock className="h-3 w-3" /> : s.status === 'missing' ? <CircleDashed className="h-3.5 w-3.5" /> : i + 1}
                </span>
                <span className="text-sm font-medium leading-tight">{s.label}</span>
              </div>
              <p className="min-h-[2.5rem] text-xs text-muted-foreground">{s.detail}</p>
              {action && (action.to
                ? <Button asChild size="sm" variant={isCurrent ? 'default' : 'outline'} className="mt-auto h-8 justify-between">
                  <Link to={action.to}>{action.label}<ArrowRight className="h-3.5 w-3.5" /></Link>
                </Button>
                : <Button size="sm" variant={isCurrent ? 'default' : 'outline'} className="mt-auto h-8 justify-between" onClick={() => onOpenTab(action.tab!)}>
                  {action.label}<ArrowRight className="h-3.5 w-3.5" />
                </Button>)}
            </li>
          )
        })}
      </ol>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* ── Machining steps ── */}
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">Machining steps</CardTitle></CardHeader>
          <CardContent>
            {ops.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-8 text-center text-sm text-muted-foreground">
                <p>No machining steps yet. Plan the operations first, then each CNC step gets its setups and program here.</p>
                <Button size="sm" onClick={() => onOpenTab('routing')}>Plan operations</Button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Step</th><th className="pr-3 font-medium">Machine</th>
                      <th className="pr-3 text-right font-medium">Setups</th><th className="pr-3 font-medium">Program</th>
                      <th className="pr-3 text-right font-medium">Setup / cycle</th><th className="font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {ops.map(o => (
                      <tr key={o.id} className="border-b last:border-0">
                        <td className="py-2.5 pr-3"><span className="font-mono text-xs text-muted-foreground">{o.sequence}</span> <span className="font-medium">{o.name}</span></td>
                        <td className="pr-3 text-muted-foreground">{o.machine ?? 'Any machine'}</td>
                        <td className="pr-3 text-right tabular-nums">{o.setupCount || '—'}</td>
                        <td className="pr-3">
                          {o.instructionReleased && o.state === 'NONE'
                            ? <Badge variant="outline">Work instruction</Badge>
                            : <Badge variant={o.state === 'NONE' ? 'secondary' : o.state === 'RELEASED' ? 'success' : 'outline'}>
                              {STATE_LABEL[o.state]}{o.version ? ` v${o.version}` : ''}{o.simulation === 'FAIL' ? ' · sim failed' : ''}
                            </Badge>}
                        </td>
                        <td className="whitespace-nowrap pr-3 text-right tabular-nums text-muted-foreground">{minutes(o.setupTimeMin)} / {minutes(o.cycleTimeMin)}</td>
                        <td className="whitespace-nowrap text-right text-xs">
                          <span className="inline-flex gap-3">
                            {camUrl && <Link className="text-primary hover:underline" to={camUrl}>Open in CAM</Link>}
                            {o.programId && canEng && <Link className="text-primary hover:underline" to={versionUrl(o, 'simulate')}>Simulate</Link>}
                            {o.programId && canEng && <Link className="text-primary hover:underline" to={versionUrl(o, 'sheets')}>Setup sheet</Link>}
                            {!o.programId && canEng && <Link className="text-primary hover:underline" to={newProgramUrl(itemId, o)}>Add program</Link>}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── 3D model, material, warnings ── */}
        <Card>
          <CardHeader><CardTitle className="text-base">Part</CardTitle></CardHeader>
          <CardContent className="space-y-4 text-sm">
            {model.hasModel ? (
              <div className="flex items-center gap-3 rounded-md border bg-muted/30 p-3">
                <Box className="h-8 w-8 text-muted-foreground" />
                <div className="flex-1">
                  <p className="font-medium">3D model attached</p>
                  <p className="text-xs text-muted-foreground">Setups and programs are worked out from it</p>
                </div>
                {camUrl && <Button asChild size="sm" variant="outline"><Link to={camUrl}>Open</Link></Button>}
              </div>
            ) : (
              <NeedsModelBox itemId={itemId} onUploaded={() => { void qc.invalidateQueries({ queryKey: ['item-manufacturing', itemId] }) }} />
            )}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
              <dt className="text-muted-foreground">Material</dt><dd className="text-right font-medium">{material.spec || '—'}</dd>
              <dt className="text-muted-foreground">Input weight</dt><dd className="text-right tabular-nums">{material.stockWeightKg ? `${material.stockWeightKg} kg` : '—'}</dd>
              <dt className="text-muted-foreground">Finish weight</dt><dd className="text-right tabular-nums">{material.finishWeightKg ? `${material.finishWeightKg} kg` : '—'}</dd>
            </dl>
            {warnings.length > 0 && (
              <ul className="space-y-1.5 border-t pt-3 text-xs text-muted-foreground">
                {warnings.map(w => (
                  <li key={w} className="flex gap-2"><TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />{w}</li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
