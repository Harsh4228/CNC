/**
 * "Manufacturing" tab of the item: the NX-like workspace of the part. A step navigator along the top (3D model →
 * Release, one small status icon each) and the chosen step's WORK right below it, on the same page. The open step is
 * kept in the URL (?tab=make&step=model) and, for the machining steps, the chosen operation (&op=): linkable, survives
 * a refresh. Every panel reuses the screen that already does that work (see ItemMakePanels); "Open full page" is only
 * a small secondary link. Status of the steps comes from one read-only call (GET /master/items/:id/manufacturing).
 */
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Lock, CircleDashed, Circle } from 'lucide-react'
import api from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { usePermissions } from '@/hooks/usePermissions'
import { MAKE_STEPS, SHORT_LABEL, PANEL_OF, needsOperation, pickOp, pickStep, withOp, withStep, type MakeStep } from '@/lib/itemWorkspace'
import { cn } from '@/lib/utils'
import { ItemDraftBar } from './ItemDraftBar'
import { DrawingPanel, FullPageLink, ModelPanel, NcStagePanel, ProgramsPanel, ReleasePanel, RoutingPanel, type MakeOp } from './ItemMakePanels'

type Status = 'done' | 'active' | 'missing' | 'blocked'
interface Op extends MakeOp {
  machine: string | null; setupTimeMin: number | null; cycleTimeMin: number | null
  version: number | null; state: 'NONE' | 'DRAFT' | 'PROVEN' | 'RELEASED'
  setupCount: number; setupApproved: boolean; simulation: 'PASS' | 'FAIL' | null; instructionReleased: boolean
}
interface Manufacturing {
  steps: { key: MakeStep; label: string; status: Status; detail: string }[]
  warnings: string[]
  ops: Op[]
  model: { revisionId: string | null; hasModel: boolean; hasDrawing: boolean }
  material: { spec: string | null; stockWeightKg: number | null; finishWeightKg: number | null; startFrom: string | null }
}

const STATE_LABEL: Record<Op['state'], string> = { NONE: 'No program', DRAFT: 'Draft', PROVEN: 'Proven', RELEASED: 'Released' }

export function ItemManufacturing({ itemId, itemCode, onOpenTab }: { itemId: string; itemCode: string; onOpenTab: (tab: string) => void }) {
  const qc = useQueryClient()
  const perms = usePermissions()
  const canCam = perms.can('cam.view')
  const canEng = perms.can('engineering.view')
  const [params, setParams] = useSearchParams()
  const [drawingView, setDrawingView] = useState<'files' | 'dims'>('files')
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['item-manufacturing', itemId],
    queryFn: () => api.get<Manufacturing>(`/master/items/${itemId}/manufacturing`).then(r => r.data),
  })

  // Dimensions and Routing hold edits that are not saved yet: once opened they stay mounted (hidden) while another step is open,
  // so moving between steps does not lose what was typed
  const [kept, setKept] = useState<string[]>([])
  const step = useMemo(() => pickStep(params.get('step'), data?.steps ?? []), [params, data])
  const op = useMemo(() => pickOp(params.get('op'), data?.ops ?? []), [params, data])
  const openPanel = PANEL_OF[step]
  useEffect(() => { if (openPanel === 'drawing' || openPanel === 'routing') setKept(k => (k.includes(openPanel) ? k : [...k, openPanel])) }, [openPanel])

  // Write the first step into the URL, so the link is exact from the start (and the item page knows which editor is inline)
  const hasStepInUrl = !!params.get('step')
  useEffect(() => {
    if (data && !hasStepInUrl) setParams(p => withStep(p, step, op?.id), { replace: true })
  }, [data, hasStepInUrl]) // eslint-disable-line react-hooks/exhaustive-deps

  if (isLoading) return <MachineLoader label="Loading the workspace…" className="min-h-[12rem]" />
  if (error || !data) {
    return (
      <div className="py-10 text-center text-sm text-muted-foreground">
        Could not load the manufacturing steps. <button className="underline" onClick={() => { void refetch() }}>Try again</button>
      </div>
    )
  }

  const { steps, ops, model, warnings, material } = data
  const go = (s: MakeStep) => setParams(p => withStep(p, s, op?.id), { replace: true })
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['item-manufacturing', itemId] }) }
  const current = steps.find(s => s.status === 'active' || s.status === 'missing')?.key
  const open = steps.find(s => s.key === step)
  const panel = PANEL_OF[step]
  const versionUrl = op?.programId && op.versionId ? `/engineering/nc-programs/${op.programId}/versions/${op.versionId}` : null
  const camUrl = canCam && model.hasModel && model.revisionId ? `/cam/${model.revisionId}` : null
  const fullPage: Record<string, string | null> = { model: camUrl, programs: camUrl, setups: versionUrl && canEng ? `${versionUrl}?tab=plan` : null,
    simulation: versionUrl && canEng ? `${versionUrl}?tab=simulate` : null, proveout: versionUrl && canEng ? `${versionUrl}?tab=sheets` : null }
  const fullHref = fullPage[step] ?? null

  return (
    <div className="space-y-4">
      {canCam && <ItemDraftBar itemId={itemId} itemCode={itemCode} revisionId={model.revisionId} hasModel={model.hasModel} canEdit={perms.can('cam.use')} onContinue={go} />}

      {/* ── Step navigator: one row, equal cells, short labels that always fit, one small status icon each ── */}
      <nav aria-label="Manufacturing steps">
        <ol className="grid grid-cols-4 gap-1 rounded-lg border bg-card p-1 lg:grid-cols-8">
          {MAKE_STEPS.map((key, i) => {
            const s = steps.find(x => x.key === key)
            if (!s) return null
            const isOpen = key === step
            const Icon = s.status === 'done' ? Check : s.status === 'blocked' ? Lock : s.status === 'missing' ? CircleDashed : Circle
            return (
              <li key={key} className="min-w-0">
                <button type="button" onClick={() => go(key)} aria-current={isOpen ? 'step' : undefined} title={`${s.label} · ${s.detail}`}
                  className={cn('flex h-10 w-full min-w-0 items-center gap-2 rounded-md px-2.5 text-left text-sm transition-colors',
                    isOpen ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>
                  <Icon aria-label={s.status} className={cn('h-4 w-4 shrink-0',
                    isOpen ? 'text-primary-foreground' : s.status === 'done' ? 'text-emerald-600' : key === current ? 'text-primary' : 'text-muted-foreground')} />
                  <span className="truncate font-medium"><span className={cn('mr-1 text-xs', isOpen ? 'opacity-80' : 'text-muted-foreground')}>{i + 1}</span>{SHORT_LABEL[key]}</span>
                </button>
              </li>
            )
          })}
        </ol>
      </nav>

      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="min-w-0 text-sm text-muted-foreground"><span className="font-medium text-foreground">{open?.label}</span>{open?.detail ? ` · ${open.detail}` : ''}</p>
        {fullHref && <FullPageLink to={fullHref} />}
        {!fullHref && (step === 'drawing' || step === 'routing') && (
          <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => onOpenTab(step === 'routing' ? 'routing' : drawingView === 'dims' ? 'dimensions' : 'drawings')}>Open full page</button>
        )}
      </div>

      {/* ── The work of the open step; machining steps get the operation list as their navigator ── */}
      <div className={cn(needsOperation(step) && ops.length > 0 && 'grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]')}>
        {needsOperation(step) && ops.length > 0 && (
          <aside aria-label="Operations" className="space-y-1 rounded-lg border bg-card p-1.5">
            {ops.map(o => (
              <button key={o.id} type="button" aria-current={o.id === op?.id ? 'true' : undefined}
                onClick={() => setParams(p => withOp(p, o.id), { replace: true })}
                className={cn('flex w-full min-w-0 flex-col gap-1 rounded-md px-2.5 py-2 text-left text-sm', o.id === op?.id ? 'bg-muted' : 'hover:bg-muted/60')}>
                <span className="truncate" title={o.name}><span className="font-mono text-xs text-muted-foreground">{o.sequence}</span> <span className="font-medium">{o.name}</span></span>
                <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant={o.state === 'RELEASED' ? 'success' : o.state === 'NONE' ? 'secondary' : 'outline'} className="shrink-0">
                    {o.instructionReleased && o.state === 'NONE' ? 'Work instruction' : `${STATE_LABEL[o.state]}${o.version ? ` v${o.version}` : ''}`}
                  </Badge>
                  <span className="truncate">{o.machine ?? 'Any machine'}</span>
                </span>
              </button>
            ))}
          </aside>
        )}
        <div className="min-w-0">
          {panel === 'model' && <ModelPanel itemId={itemId} revisionId={model.revisionId} hasModel={model.hasModel} canCam={canCam} material={material} warnings={warnings} onUploaded={refresh} />}
          {(panel === 'drawing' || kept.includes('drawing')) && <div hidden={panel !== 'drawing'}><DrawingPanel itemId={itemId} view={drawingView} onView={setDrawingView} onGoToDrawings={() => setDrawingView('files')} /></div>}
          {(panel === 'routing' || kept.includes('routing')) && <div hidden={panel !== 'routing'}><RoutingPanel itemId={itemId} itemCode={itemCode} /></div>}
          {panel === 'ncStage' && <NcStagePanel step={step} op={op} itemCode={itemCode} canEng={canEng} />}
          {panel === 'programs' && <ProgramsPanel op={op} itemCode={itemCode} canEng={canEng} canCam={canCam} revisionId={model.revisionId} />}
          {panel === 'release' && <ReleasePanel itemId={itemId} steps={steps} warnings={warnings} />}
        </div>
      </div>
    </div>
  )
}
