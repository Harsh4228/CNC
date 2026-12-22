/**
 * One 3D model as a guided workspace, in the order a programmer works: Model, Setup, Operations, Code, Check.
 * Each step shows only its own controls. The one 3D view stays beside Setup and Operations for picking holes, pockets and
 * the zero. Every step stays mounted (hidden when not current) so nothing typed or picked is lost on the way.
 */
import { lazy, Suspense, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Play } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { PageHeader } from '@/components/shared/PageHeader'
import { usePermissions } from '@/hooks/usePermissions'
import { camApi, type CamResult } from '@/lib/api'
import { loadCamSettings, programExtension, saveCamSettings, type CamSettings } from '@/lib/camSettings'
import { CAM_STEPS, type CamStep } from '@/lib/camWorkspace'
import { apiMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'
import { ByHand } from './ByHand'
import type { CamSetupRow } from './CamRoute'
import { StepBar, Hint, Panel } from './CamUi'
import { PocketMap, ToolPathView } from './CamViews'
import { CheckStep } from './CheckStep'
import { CodeStep, type ProgramTab } from './CodeStep'
import { LatheByHand } from './LatheByHand'
import { AssemblyPanel } from './AssemblyPanel'
import { FeaturesPanel } from './ModelEditor'
import { useModelEdits, type Placer } from './useModelEdits'
import { loadLatheExtra, saveLatheExtra, type LatheExtra } from './LatheOptions'
import { SetupStep } from './SetupStep'
import { useHandState } from './useHandState'
import { useItemDraft } from './useItemDraft'
import { formatDateTime } from '@/lib/utils'

const ModelViewer = lazy(() => import('./ModelViewer'))

/** The page (/cam/:revId) */
export default function CamJob() {
  const { revId = '' } = useParams()
  return <CamWorkspace revId={revId} />
}

/**
 * The whole guided workspace of one model. `embedded`: shown inside the item's Manufacturing workspace, so it has no
 * page header of its own (a small title line with the Make code button instead).
 */
export function CamWorkspace({ revId, embedded = false }: { revId: string; embedded?: boolean }) {
  const { can } = usePermissions()
  const [settings, setSettings] = useState<CamSettings>(loadCamSettings)
  const [result, setResult] = useState<{ data: CamResult; settings: CamSettings } | null>(null)
  const [step, setStep] = useState<CamStep>('model')
  const [programTab, setProgramTab] = useState('')
  const [work, setWork] = useState<'lathe' | 'mill'>('lathe')
  // Parting off, live tooling and the other lathe options: chosen in Setup, used by the lathe steps; kept in this browser
  const [extra, setExtraState] = useState<LatheExtra>(loadLatheExtra)
  const setExtra = (e: LatheExtra) => { setExtraState(e); saveLatheExtra(e) }
  const [latheMade, setLatheMade] = useState<CamResult | null>(null)
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['cam-model', revId], queryFn: () => camApi.open(revId) })

  // The model editor: stock, added features and fixtures saved with this revision; `placer` turns the next click on the model into a position
  const edits = useModelEdits(revId)
  const [placer, setPlacer] = useState<Placer | null>(null)
  const hand = useHandState(revId, settings, (r) => { setProgramTab(`hand-${r.programs[0]?.side ?? 'A'}`); setStep('code') })
  // The item's saved draft: put back on open, saved a moment after every change
  const draft = useItemDraft({
    itemId: data?.model.itemId ?? undefined, revId, step, hand, canSave: can('cam.use'),
    onRestore: (saved) => { if (saved && CAM_STEPS.some(s => s.key === saved)) setStep(saved as CamStep) },
  })
  const generate = useMutation({
    mutationFn: (s: CamSettings) => camApi.generate(revId, s).then(d => ({ data: d, settings: s })),
    onSuccess: (r) => {
      saveCamSettings(r.settings)
      setProgramTab(r.data.setups.length ? `auto-lathe-${r.data.setups[0].end}` : `auto-vmc-${r.data.drill[0]?.side ?? 'A'}`)
      setStep('code')
      setResult(r)
    },
    onError: (e) => toast({ title: 'Could not make the code', description: apiMessage(e), variant: 'destructive' }),
  })

  if (isLoading) return <LoadingSpinner />
  if (error || !data) {
    return (
      <Alert variant="destructive">
        <AlertDescription className="flex items-center justify-between gap-2">{apiMessage(error)}<Button size="sm" variant="outline" onClick={() => { void refetch() }}>Retry</Button></AlertDescription>
      </Alert>
    )
  }

  const { model, route } = data
  const made = result?.data ?? null
  const stale = !!result && JSON.stringify(result.settings) !== JSON.stringify(settings)
  const dialect = result?.settings.mill.dialect ?? settings.mill.dialect
  const canRoute = can('routings.edit') && can('cam.use') && !!model.itemId
  const saveSteps = can('engineering.edit') && model.itemId ? route.filter(s => s.workType !== 'MANUAL' && s.workType !== 'OUTSIDE' && !s.isExternal) : null
  const turned = hand.shape?.frame.turned ?? made?.part.turned ?? false
  const rows: CamSetupRow[] = [
    ...(made?.setups.map(s => ({ key: s.end, label: `Lathe setup ${s.end}`, minutes: s.minutes, lathe: true })) ?? []),
    ...(made?.drill.map(d => ({ key: `D${d.side}`, label: d.side === 'R' ? 'VMC 4th axis' : `VMC side ${d.side}`, minutes: d.minutes, lathe: false })) ?? []),
  ]

  const no = model.drawingNo
  const programs: ProgramTab[] = [
    ...(made?.setups.map((s): ProgramTab => ({
      id: `auto-lathe-${s.end}`, label: `Lathe end ${s.end}`, code: s.code, notes: s.notes, controller: 'FANUC', programNo: `${no}-${s.end}`,
      fileName: `${no}-end-${s.end}.${programExtension(dialect, true)}`,
      info: <>About <b>{s.minutes} min</b> cutting · stock Ø{2 * s.stockR} · checked against the model: largest difference {s.deviation} mm</>,
      picture: <ToolPathView setup={s} length={made.part.length} />,
    })) ?? []),
    ...(made?.drill.map((d): ProgramTab => ({
      id: `auto-vmc-${d.side}`, label: d.side === 'R' ? 'VMC 4th axis' : `VMC side ${d.side}`, code: d.code, notes: d.notes, controller: dialect, programNo: `${no}-D${d.side}`,
      fileName: `${no}-${d.side === 'R' ? '4th-axis' : `side-${d.side}`}.${programExtension(dialect)}`,
      info: <>{d.holes} hole(s) drilled · about {d.minutes} min · {d.tools.join(', ')}</>,
      picture: <PocketMap outlines={d.outlines} paths={d.paths} />,
    })) ?? []),
    ...(hand.make.data?.programs.map((p): ProgramTab => ({
      id: `hand-${p.side}`, label: `By hand · side ${p.side}`, code: p.code, notes: p.notes, controller: settings.mill.dialect, programNo: `${no}-H${p.side}`,
      fileName: `${no}-hand-${p.side}.${programExtension(settings.mill.dialect)}`,
      info: <>About {p.minutes} min · {p.tools.join(', ')}</>,
      picture: <PocketMap outlines={p.outlines} paths={p.paths} />,
    })) ?? []),
    ...(latheMade?.setups.map((s): ProgramTab => ({
      id: `lathe-${s.end}`, label: `Lathe by hand · end ${s.end}`, code: s.code, notes: s.notes, controller: 'FANUC', programNo: `${no}-L${s.end}`,
      fileName: `${no}-lathe-${s.end}.${programExtension(settings.mill.dialect, true)}`,
      info: <>About {s.minutes} min</>,
    })) ?? []),
  ]

  const makeButton = (
    <Button disabled={generate.isPending} onClick={() => generate.mutate(settings)} title="Reads the model and writes the programs by itself from the settings. Nothing is saved."><Play className="mr-2 h-4 w-4" />{generate.isPending ? 'Reading the model…' : 'Make code'}</Button>
  )
  const showViewer = step === 'model' || step === 'setup' || step === 'operations'
  const beside = step === 'setup' || step === 'operations'
  const picking = step === 'setup' || step === 'operations'

  return (
    <div className="space-y-4">
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{model.drawingNo} · Rev {model.revision}{model.itemCode ? '' : ' · not linked to an item'}</p>
          {makeButton}
        </div>
      ) : (
        <PageHeader
          title={`${model.drawingNo} · Rev ${model.revision}`}
          description={model.itemCode ? `${model.itemCode} ${model.itemName ?? ''}` : 'Not linked to an item. Link it under Engineering → Drawings to update a route.'}
          actions={makeButton}
        />
      )}
      <StepBar step={step} onStep={setStep} badges={{ operations: hand.ops.length || undefined, code: programs.length || undefined }} />
      {model.itemId && draft.state !== 'idle' && (
        <p role="status" className={cn('text-xs', draft.state === 'error' ? 'text-destructive' : 'text-muted-foreground')}>
          {draft.state === 'saving' ? 'Saving your work to the item…'
            : draft.state === 'error' ? 'Could not save your work to the item. It is kept in this browser; it will be saved on your next change.'
              : `Your work is saved to the item${draft.savedAt ? ` · ${formatDateTime(draft.savedAt)}` : ''}`}
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {/* The one 3D view: wide in Model, beside the panel in Setup and Operations, hidden in Code and Check */}
        <div className={cn('min-w-0', !showViewer && 'hidden', beside ? 'lg:col-start-2 lg:row-start-1 lg:sticky lg:top-2' : 'lg:col-span-2')}>
          <Suspense fallback={<LoadingSpinner />}><ModelViewer revId={revId} select={placer ? { faces: [], hint: placer.hint, onFace: (_f, at) => placer.onPoint(at), onPoint: placer.onPoint } : picking ? hand.select : undefined} /></Suspense>
        </div>

        <div className={cn('min-w-0', beside ? 'lg:col-start-1 lg:row-start-1' : 'lg:col-span-2')}>
          <div hidden={step !== 'model'} className="space-y-3">
            <Panel title="This model" help="What the program was read from. Click a face to see its size; click a second to measure between them.">
              {made ? (
                <p className="text-sm">
                  {made.part.turned ? <>Turned part: Ø{made.part.maxDia} × {made.part.length} long</> : <>Not a turned part: only milling and drilling are made</>}
                  {' · '}{made.part.holes.length} hole(s){made.part.pockets > 0 && <> · {made.part.pockets} pocket(s) / slot(s)</>} · {made.part.unitNote}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">Look at the model, then open <b>Setup</b> to give the stock and where zero is. Nothing is saved or changed by making code.</p>
              )}
            </Panel>
            <AssemblyPanel revId={revId} />
            <FeaturesPanel edits={edits} frame={hand.shape?.frame} setPlacer={setPlacer} />
          </div>

          <div hidden={step !== 'setup'}>
            <SetupStep settings={settings} turned={turned || (made?.part.turned ?? false)} onChange={setSettings} hand={hand} extra={extra} onExtra={setExtra} edits={edits} setPlacer={setPlacer} />
          </div>

          <div hidden={step !== 'operations'} className="space-y-4">
            {turned && (
              <div role="group" aria-label="Kind of work" className="inline-flex rounded-md border p-0.5">
                {([['lathe', 'Lathe'], ['mill', 'Milling and drilling']] as const).map(([k, label]) => (
                  <button key={k} type="button" aria-pressed={work === k} onClick={() => setWork(k)} className={cn('min-h-9 rounded px-3 text-sm font-medium', work === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}>{label}</button>
                ))}
              </div>
            )}
            {turned && (
              <div hidden={work !== 'lathe'}>
                <LatheByHand revId={revId} settings={settings} extra={extra} onExtra={setExtra} onMade={(r) => { setLatheMade(r); setProgramTab(`lathe-${r.setups[0]?.end ?? 'A'}`); setStep('code') }} onReset={() => setLatheMade(null)} />
              </div>
            )}
            <div hidden={turned && work !== 'mill'}>
              <ByHand revId={revId} fileName={no} settings={settings} steps={saveSteps} hand={hand} />
            </div>
          </div>

          <div hidden={step !== 'code'}>
            <CodeStep programs={programs} value={programTab} onValue={setProgramTab} stale={stale} steps={saveSteps} />
          </div>

          <div hidden={step !== 'check'}>
            <CheckStep made={made} programs={programs} settings={settings} onChange={setSettings} revId={revId} routeRows={canRoute ? rows : null} route={route} />
            {!made && programs.length === 0 && <Hint>Make code first.</Hint>}
          </div>
        </div>
      </div>
    </div>
  )
}
