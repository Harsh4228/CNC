/**
 * The panels of the item's Manufacturing workspace: each step's work, done right here on the item by reusing the
 * screens that already exist (3D viewer, manufacturability report, routing editor, NC workflow, CAM workspace).
 * Heavy ones are loaded only when their step is opened.
 */
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Check, CircleDashed, TriangleAlert } from 'lucide-react'
import { NeedsModelBox } from '@/components/engineering/NeedsModelBox'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DfmReport } from '@/pages/cam/DfmReport'
import { masterApi } from '@/lib/api'
import { NC_TABS, type MakeStep } from '@/lib/itemWorkspace'
import { cn } from '@/lib/utils'

const ModelViewer = lazy(() => import('@/pages/cam/ModelViewer'))
const CamWorkspace = lazy(() => import('@/pages/cam/CamJob').then(m => ({ default: m.CamWorkspace })))
const StepNcPanel = lazy(() => import('@/components/engineering/StepNcPanel').then(m => ({ default: m.StepNcPanel })))
const ItemRoutingPanel = lazy(() => import('../ItemRoutingPanel').then(m => ({ default: m.ItemRoutingPanel })))
const ItemDrawingFiles = lazy(() => import('../ItemDrawingFiles').then(m => ({ default: m.ItemDrawingFiles })))
const ItemDimensionsPanel = lazy(() => import('../ItemDimensionsPanel').then(m => ({ default: m.ItemDimensionsPanel })))

const Wait = ({ children }: { children: ReactNode }) => (
  <Suspense fallback={<MachineLoader label="Loading…" className="min-h-[10rem]" />}>{children}</Suspense>
)

/** Small, secondary: the same work on its own full page */
export function FullPageLink({ to, children = 'Open full page' }: { to: string; children?: ReactNode }) {
  return <Link to={to} className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">{children}</Link>
}

export interface MakeOp { id: string; sequence: number; name: string; programId: string | null; versionId: string | null }

/** Two-way switch inside a panel (e.g. Drawings | Dimensions) */
function Switch<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[]; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md border p-0.5">
      {options.map(([k, text]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}
          className={cn('min-h-8 rounded px-3 text-sm font-medium', value === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>{text}</button>
      ))}
    </div>
  )
}

export function ModelPanel({ itemId, revisionId, hasModel, material, warnings, canCam, onUploaded }: {
  itemId: string; revisionId: string | null; hasModel: boolean; canCam: boolean; onUploaded: () => void
  material: { spec: string | null; stockWeightKg: number | null; finishWeightKg: number | null }
  warnings: string[]
}) {
  if (!hasModel || !revisionId) return <NeedsModelBox itemId={itemId} onUploaded={onUploaded} />
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0"><Wait><ModelViewer revId={revisionId} /></Wait></div>
      <div className="space-y-4">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Can it be made well?</CardTitle></CardHeader>
          <CardContent>{canCam ? <DfmReport revId={revisionId} /> : <p className="text-sm text-muted-foreground">Needs the CAM permission.</p>}</CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-3 pt-4 text-sm">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
              <dt className="text-muted-foreground">Material</dt><dd className="text-right font-medium">{material.spec || '—'}</dd>
              <dt className="text-muted-foreground">Input weight</dt><dd className="text-right tabular-nums">{material.stockWeightKg ? `${material.stockWeightKg} kg` : '—'}</dd>
              <dt className="text-muted-foreground">Finish weight</dt><dd className="text-right tabular-nums">{material.finishWeightKg ? `${material.finishWeightKg} kg` : '—'}</dd>
            </dl>
            {warnings.length > 0 && (
              <ul className="space-y-1.5 border-t pt-3 text-xs text-muted-foreground">
                {warnings.map(w => <li key={w} className="flex gap-2"><TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />{w}</li>)}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

export function DrawingPanel({ itemId, onGoToDrawings, view, onView }: { itemId: string; onGoToDrawings: () => void; view: 'files' | 'dims'; onView: (v: 'files' | 'dims') => void }) {
  const [dimsSeen, setDimsSeen] = useState(view === 'dims')
  useEffect(() => { if (view === 'dims') setDimsSeen(true) }, [view])
  return (
    <div className="space-y-3">
      <Switch label="Drawing or dimensions" value={view} onChange={onView} options={[['files', 'Drawings'], ['dims', 'Dimensions']] as const} />
      {/* Both stay mounted once opened: switching between them must not drop dimension edits that are not saved yet */}
      <div hidden={view !== 'files'}><Wait><ItemDrawingFiles itemId={itemId} /></Wait></div>
      {(view === 'dims' || dimsSeen) && <div hidden={view !== 'dims'}><Wait><ItemDimensionsPanel itemId={itemId} onGoToDrawings={onGoToDrawings} /></Wait></div>}
    </div>
  )
}

export function RoutingPanel({ itemId, itemCode }: { itemId: string; itemCode: string }) {
  return <Wait><ItemRoutingPanel itemId={itemId} itemCode={itemCode} /></Wait>
}

/** Setups, simulation and prove-out: one stage of the NC workflow of the chosen operation */
export function NcStagePanel({ step, op, itemCode, canEng }: { step: MakeStep; op: MakeOp | null; itemCode: string; canEng: boolean }) {
  if (!op) return <p className="py-8 text-center text-sm text-muted-foreground">No machining steps yet. Plan the operations first (step 3).</p>
  if (!canEng) return <p className="py-8 text-center text-sm text-muted-foreground">This step needs the engineering permission.</p>
  return <Wait><StepNcPanel key={`${op.id}-${step}`} op={{ id: op.id, sequence: op.sequence }} itemCode={itemCode} only={NC_TABS[step]} /></Wait>
}

/** NC programs: the versions of the chosen operation (create, save) and the CAM workspace of the item's 3D model */
export function ProgramsPanel({ op, itemCode, canEng, canCam, revisionId }: { op: MakeOp | null; itemCode: string; canEng: boolean; canCam: boolean; revisionId: string | null }) {
  const [view, setView] = useState<'versions' | 'cam'>('versions')
  const camOk = canCam && !!revisionId
  return (
    <div className="space-y-3">
      {camOk && <Switch label="Program versions or CAM" value={view} onChange={setView} options={[['versions', 'Program versions'], ['cam', 'Make code in CAM']] as const} />}
      {view === 'cam' && camOk
        ? <Wait><CamWorkspace revId={revisionId!} embedded /></Wait>
        : !op ? <p className="py-8 text-center text-sm text-muted-foreground">No machining steps yet. Plan the operations first (step 3).</p>
          : !canEng ? <p className="py-8 text-center text-sm text-muted-foreground">Program versions need the engineering permission.</p>
            : <Wait><StepNcPanel key={op.id} op={{ id: op.id, sequence: op.sequence }} itemCode={itemCode} only={NC_TABS.programs} /></Wait>}
    </div>
  )
}

/** Release: what is done and exactly what blocks it. The Release button is the one in the bar at the top of the item. */
export function ReleasePanel({ itemId, steps, warnings }: { itemId: string; steps: { key: string; label: string; status: string; detail: string }[]; warnings: string[] }) {
  const { data: item, isLoading } = useQuery({ queryKey: ['item', itemId], queryFn: () => masterApi.getItem(itemId) })
  const blockers: string[] = (item as { releaseBlockers?: string[] } | undefined)?.releaseBlockers ?? []
  const released = (item as { status?: string } | undefined)?.status === 'RELEASED'
  if (isLoading) return <MachineLoader label="Loading…" className="min-h-[8rem]" />
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">{released ? 'Released' : blockers.length ? 'What blocks release' : 'Ready to release'}</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          {blockers.length > 0
            ? <ul className="space-y-1.5">{blockers.map(b => <li key={b} className="flex gap-2"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{b}</li>)}</ul>
            : <p className="text-muted-foreground">{released ? 'This item can be quoted and produced.' : 'Nothing blocks the release. Use Release Item in the bar at the top of this page (switch to Edit).'}</p>}
          {warnings.length > 0 && <ul className="space-y-1 border-t pt-3 text-xs text-muted-foreground">{warnings.map(w => <li key={w}>{w}</li>)}</ul>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Checklist</CardTitle></CardHeader>
        <CardContent>
          <ul className="space-y-2 text-sm">
            {steps.filter(s => s.key !== 'release').map(s => (
              <li key={s.key} className="flex items-start gap-2">
                {s.status === 'done' ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
                <span><span className="font-medium">{s.label}</span> <span className="text-muted-foreground">· {s.detail}</span></span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
