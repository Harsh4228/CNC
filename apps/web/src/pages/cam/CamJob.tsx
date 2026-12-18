/** One 3D model: choose the cutting values, make the code, look at the tool path, then put the setups in the route. */
import { lazy, Suspense, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Play } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { PageHeader } from '@/components/shared/PageHeader'
import { usePermissions } from '@/hooks/usePermissions'
import { camApi, type CamHole, type CamResult } from '@/lib/api'
import { loadCamSettings, programExtension, saveCamSettings, threadsFor, type CamSettings } from '@/lib/camSettings'
import { apiMessage } from '@/lib/errors'
import { ByHand } from './ByHand'
import { CamProgram } from './CamProgram'
import { CamRoute, type CamSetupRow } from './CamRoute'
import { CamSettingsPanel } from './CamSettingsPanel'
import { CamThreads } from './CamThreads'
import { HoleMap, PocketMap, ToolPathView } from './CamViews'

const ModelViewer = lazy(() => import('./ModelViewer'))
const SIDE = { A: 'from end A', B: 'from end B', R: 'from the side' }

export default function CamJob() {
  const { revId = '' } = useParams()
  const { can } = usePermissions()
  const [settings, setSettings] = useState<CamSettings>(loadCamSettings)
  const [result, setResult] = useState<{ data: CamResult; settings: CamSettings } | null>(null)
  const [tab, setTab] = useState('model')
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['cam-model', revId], queryFn: () => camApi.open(revId) })

  const generate = useMutation({
    mutationFn: (s: CamSettings) => camApi.generate(revId, s).then(d => ({ data: d, settings: s })),
    onSuccess: (r) => {
      saveCamSettings(r.settings)
      if (!result) setTab(r.data.setups.length ? 'A' : r.data.drill.length ? 'drill' : 'holes')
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
  const made = result?.data
  const stale = !!result && JSON.stringify(result.settings) !== JSON.stringify(settings)
  const dialect = result?.settings.mill.dialect ?? settings.mill.dialect
  const canRoute = can('routings.edit') && can('cam.use') && !!model.itemId
  const saveSteps = can('engineering.edit') && model.itemId ? route.filter(s => s.workType !== 'MANUAL' && s.workType !== 'OUTSIDE' && !s.isExternal) : null
  const rows: CamSetupRow[] = [
    ...(made?.setups.map(s => ({ key: s.end, label: `Lathe setup ${s.end}`, minutes: s.minutes, lathe: true })) ?? []),
    ...(made?.drill.map(d => ({ key: `D${d.side}`, label: d.side === 'R' ? 'VMC 4th axis' : `VMC side ${d.side}`, minutes: d.minutes, lathe: false })) ?? []),
  ]

  return (
    <div>
      <PageHeader
        title={`${model.drawingNo} · Rev ${model.revision}`}
        description={model.itemCode ? `${model.itemCode} ${model.itemName ?? ''}` : 'Not linked to an item — link it under Engineering → Drawings to update a route.'}
        actions={<Button disabled={generate.isPending} onClick={() => generate.mutate(settings)}><Play className="mr-2 h-4 w-4" />{generate.isPending ? 'Reading the model…' : 'Make code'}</Button>}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <CamSettingsPanel settings={settings} turned={made?.part.turned ?? true} onChange={setSettings} />
        <div className="min-w-0 space-y-3">
          {!made && (
            <p className="text-sm text-muted-foreground">
              Check the model, then the settings on the left, and press <b>Make code</b>. Nothing is saved or changed by making code.
            </p>
          )}
          {made && (
            <>
              <Alert variant="destructive"><AlertDescription>Machine-made code. Check it on the control's graphics, then dry run with the tool raised before cutting metal.</AlertDescription></Alert>
              {stale && <Alert><AlertDescription>Settings changed — press <b>Make code</b> again. Below is the earlier code.</AlertDescription></Alert>}
              {made.part.warnings.length > 0 && (
                <Alert><AlertDescription><ul className="list-disc pl-4">{made.part.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></AlertDescription></Alert>
              )}
              <p className="text-sm">
                {made.part.turned ? <>Turned part: Ø{made.part.maxDia} × {made.part.length} long</> : <>Not a turned part: only milling and drilling are made</>}
                {' · '}{made.part.holes.length} hole(s){made.part.pockets > 0 && <> · {made.part.pockets} pocket(s) / slot(s)</>} · {made.part.unitNote}
              </p>
            </>
          )}
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="h-auto flex-wrap justify-start">
              <TabsTrigger value="model">3D model</TabsTrigger>
              <TabsTrigger value="hand">By hand</TabsTrigger>
              {made?.setups.map(s => <TabsTrigger key={s.end} value={s.end}>Lathe end {s.end}</TabsTrigger>)}
              {!!made?.drill.length && <TabsTrigger value="drill">VMC</TabsTrigger>}
              {!!made?.part.diameters.length && <TabsTrigger value="threads">Lathe threads</TabsTrigger>}
              {made && <TabsTrigger value="holes">Holes ({made.part.holes.length})</TabsTrigger>}
              {made?.tolerance && <TabsTrigger value="tolerance">Tolerances</TabsTrigger>}
              {made && canRoute && rows.length > 0 && <TabsTrigger value="route">Route</TabsTrigger>}
            </TabsList>

            {/* Kept mounted: the view, the picked faces and the zoom stay when looking at another tab */}
            <TabsContent value="model" forceMount>
              <div hidden={tab !== 'model'}><Suspense fallback={<LoadingSpinner />}><ModelViewer revId={revId} /></Suspense></div>
            </TabsContent>
            <TabsContent value="hand">
              <ByHand revId={revId} fileName={model.drawingNo} settings={settings} steps={saveSteps} />
            </TabsContent>
          {made && (
            <>
              {made.setups.map(s => (
                <TabsContent key={s.end} value={s.end} className="space-y-3">
                  <p className="text-sm">About <b>{s.minutes} min</b> cutting · stock Ø{2 * s.stockR} · program checked against the model: largest difference {s.deviation} mm</p>
                  <ToolPathView setup={s} length={made.part.length} />
                  <CamProgram key={s.code} code={s.code} notes={s.notes} steps={saveSteps} controller="FANUC"
                    fileName={`${model.drawingNo}-end-${s.end}.nc`} programNo={`${model.drawingNo}-${s.end}`} />
                </TabsContent>
              ))}

              <TabsContent value="drill" className="space-y-6">
                {made.drill.map(d => (
                  <div key={d.side} className="space-y-2">
                    <p className="text-sm"><b>{d.side === 'R' ? '4th axis' : `Side ${d.side}`}</b> · {d.holes} hole(s) drilled · about {d.minutes} min · {d.tools.join(', ')}</p>
                  <PocketMap outlines={d.outlines} paths={d.paths} />
                    <CamProgram key={d.code} code={d.code} notes={d.notes} steps={saveSteps} controller={dialect}
                      fileName={`${model.drawingNo}-${d.side === 'R' ? '4th-axis' : `side-${d.side}`}.${programExtension(dialect)}`} programNo={`${model.drawingNo}-D${d.side}`} />
                  </div>
                ))}
              </TabsContent>

              <TabsContent value="threads">
              <CamThreads diameters={made.part.diameters} settings={settings} onChange={setSettings} />
            </TabsContent>

            <TabsContent value="holes" className="space-y-3">
                <Holes holes={made.part.holes} outerDia={made.part.maxDia} settings={settings} onChange={setSettings} />
              </TabsContent>

              {made.tolerance && (
                <TabsContent value="tolerance" className="space-y-2 text-sm">
                  <p>From drawing {made.tolerance.drawing}. The code aims at the middle of the tolerance for these diameters:</p>
                  {made.tolerance.matched.length === 0 && <p className="text-muted-foreground">None matched.</p>}
                  <ul>
                    {made.tolerance.matched.map((m, i) => <li key={i}>{m.balloonNo && <b className="mr-2">Balloon {m.balloonNo}</b>}{m.bore ? 'Bore' : 'Outside'} Ø{m.dia} → cut to Ø{m.aim}</li>)}
                  </ul>
                  {made.tolerance.unmatched.length > 0 && (
                    <p className="text-amber-700">No tolerance found on the drawing for: {made.tolerance.unmatched.map(u => `Ø${u.dia}`).join(', ')} — cut to the model size.</p>
                  )}
                </TabsContent>
              )}

              {canRoute && (
                <TabsContent value="route" forceMount>
                  {/* Kept mounted: the choices stay when looking at another tab */}
                  <div hidden={tab !== 'route'}><CamRoute revId={revId} rows={rows} route={route} /></div>
                </TabsContent>
              )}
            </>
          )}
          </Tabs>
        </div>
      </div>
    </div>
  )
}

function Holes({ holes, outerDia, settings, onChange }: { holes: CamHole[]; outerDia: number; settings: CamSettings; onChange: (s: CamSettings) => void }) {
  if (!holes.length) return <p className="text-sm text-muted-foreground">No holes found apart from the bore.</p>
  const sizes = [...new Set(holes.filter(h => !h.note && h.side !== 'R').map(h => h.dia))]
  const choose = (dia: number, name: string) => {
    const thread = threadsFor(dia).find(t => t.name === name)
    const others = settings.mill.taps.filter(t => t.holeDia !== dia)
    onChange({ ...settings, mill: { ...settings.mill, taps: thread ? [...others, { holeDia: dia, name, pitch: thread.pitch, drillDia: thread.drill }] : others } })
  }
  return (
    <>
      {sizes.length > 0 && (
        <div className="rounded-md border p-3">
          <p className="mb-2 text-sm font-semibold">Threads (the model does not say which holes are tapped — take it from the drawing)</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {sizes.map(dia => (
              <label key={dia} className="flex items-center gap-2 text-sm">
                <span className="w-24">Ø{dia} hole</span>
                <select className="h-9 flex-1 rounded-md border border-input bg-background px-2 text-sm" value={settings.mill.taps.find(t => t.holeDia === dia)?.name ?? ''} onChange={e => choose(dia, e.target.value)}>
                  <option value="">Drill only</option>
                  {threadsFor(dia).map(t => <option key={t.name} value={t.name}>Tap {t.name} (drill {t.drill})</option>)}
                </select>
              </label>
            ))}
          </div>
        </div>
      )}
      <HoleMap holes={holes.filter(h => h.side !== 'R')} outerDia={outerDia} />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1">No</th><th>Ø</th><th>X</th><th>Y</th><th>Depth</th><th>Kind</th><th>Drilled</th><th>Note</th></tr></thead>
          <tbody>
            {[...holes.filter(h => h.side !== 'R'), ...holes.filter(h => h.side === 'R')].map((h, i) => (
              <tr key={i} className="border-b">
                <td className="py-1">{i + 1}</td><td>{h.dia}</td><td>{h.x}</td><td>{h.y}</td>
                <td>{Math.round((h.top - h.bottom) * 1000) / 1000}</td><td>{h.through ? 'Through' : 'Blind'}</td><td>{SIDE[h.side]}</td>
                <td className="text-amber-700">{h.note ?? (h.side === 'R' ? `4th axis: hole at ${h.angle}° round the part, from outside Ø${(2 * h.y).toFixed(1)}` : '')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
