/**
 * Beyond flat work: tilted planes (3+2 axis) and 3D roughing by Z-level. Mounted under the By hand tab.
 * Both only read the model and make code. Nothing is kept. Everything is said in plain words, because a refused
 * program is a safe program: the person needs to know what to change.
 */
import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Box, Layers, Play, RotateCw, Upload, Waves } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { FormField } from '@/components/shared/FormField'
import { camSurfaceApi, type CamFinishingBody, type CamKinematics, type CamRoughingBody } from '@/lib/api/camSurface'
import type { CamRouteStep } from '@/lib/api'
import { programExtension, type CamSettings } from '@/lib/camSettings'
import { apiMessage } from '@/lib/errors'
import { CamProgram } from './CamProgram'

const SELECT = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'
const KIN_KEY = 'cam-kinematics'
// A stand-in, not a machine. It is labelled as such on the screen and in the code.
const DEFAULT_KIN: CamKinematics = { type: 'TABLE_TABLE', tiltAxis: 'A', tiltSign: 1, tiltOffset: 0, turnSign: 1, turnOffset: 0, tiltMin: -90, tiltMax: 90 }
const loadKin = (): CamKinematics => {
  try { return { ...DEFAULT_KIN, ...(JSON.parse(localStorage.getItem(KIN_KEY) ?? '{}') as Partial<CamKinematics>) } } catch { return DEFAULT_KIN }
}

interface Props { revId: string; fileName: string; settings: CamSettings; steps: CamRouteStep[] | null }

export function Surface3D({ revId, fileName, settings, steps }: Props) {
  const [kin, setKin] = useState<CamKinematics>(loadKin)
  const [holder, setHolder] = useState({ dia: '50', stickOut: '60' })
  const [rough, setRough] = useState({ dia: '10', corner: '0', stickOut: '60', holder: '', stepDown: '2', stepOver: '50', radial: '0.5', axial: '0.3', margin: '5', toolNo: '5', side: 'A' as 'A' | 'B' })
  const file = useRef<HTMLInputElement>(null)
  const [fin, setFin] = useState({ dia: '6', corner: '3', stickOut: '60', holder: '', strategy: 'BOTH' as CamFinishingBody['strategy'], slope: '45', stepDown: '1', scallop: '0.02', angle: '0', leave: '0', tol: '0.01', toolNo: '7' })
  const [rest, setRest] = useState({ dia: '16', toolNo: '4' })
  const finFile = useRef<HTMLInputElement>(null)
  const restFile = useRef<HTMLInputElement>(null)
  const setK = (patch: Partial<CamKinematics>) => setKin((k) => { const next = { ...k, ...patch }; try { localStorage.setItem(KIN_KEY, JSON.stringify(next)) } catch { /* not kept */ } return next })

  const tilted = useMutation({
    mutationFn: () => camSurfaceApi.tilted(revId, {
      kinematics: { ...kin, planeOn: kin.planeOn?.trim() || undefined, planeOff: kin.planeOff?.trim() || undefined },
      // Tilted planes are written for Fanuc code only
      mill: { ...settings.mill, dialect: 'FANUC' }, holderDia: Number(holder.dia), stickOut: Number(holder.stickOut), firstWorkOffset: 55,
    }),
    onError: (e) => toast({ title: 'Could not find tilted planes', description: apiMessage(e), variant: 'destructive' }),
  })

  const roughBody = (): CamRoughingBody => {
    // 3D roughing is written as Fanuc or Siemens text only; the other controls are made from the drilling and milling programs
    if (settings.mill.dialect !== 'FANUC' && settings.mill.dialect !== 'SIEMENS') throw new Error('3D roughing is written for Fanuc and Siemens only. Choose one of them under CAM settings, then make the code.')
    return {
    dialect: settings.mill.dialect, programNo: 3000,
    tool: { toolNo: Number(rough.toolNo), dia: Number(rough.dia), cornerRadius: Number(rough.corner) || 0, stickOut: Number(rough.stickOut), ...(Number(rough.holder) > 0 ? { holderDia: Number(rough.holder) } : {}) },
    stepDown: Number(rough.stepDown), stepOver: Number(rough.stepOver) / 100, radialAllowance: Number(rough.radial), axialAllowance: Number(rough.axial),
    stockMargin: Number(rough.margin), safeZ: settings.mill.safeZ, cuttingSpeed: settings.mill.millSpeed, feedPerTooth: settings.mill.feedPerTooth,
    flutes: settings.mill.flutes, rampAngle: 3, side: rough.side,
    }
  }
  const roughing = useMutation({
    mutationFn: () => camSurfaceApi.roughing(revId, roughBody()),
    onError: (e) => toast({ title: 'Roughing was not made', description: apiMessage(e), variant: 'destructive' }),
  })
  const stl = useMutation({
    mutationFn: (f: File) => camSurfaceApi.roughingStl(f, roughBody()),
    onError: (e) => toast({ title: 'Roughing was not made', description: apiMessage(e), variant: 'destructive' }),
  })
  const result = stl.data ?? roughing.data
  const r = (patch: Partial<typeof rough>) => setRough(x => ({ ...x, ...patch }))
  const f = (patch: Partial<typeof fin>) => setFin(x => ({ ...x, ...patch }))

  const finBody = (): CamFinishingBody => {
    if (settings.mill.dialect !== 'FANUC' && settings.mill.dialect !== 'SIEMENS') throw new Error('3D finishing is written for Fanuc and Siemens only. Choose one of them under CAM settings, then make the code.')
    return {
      dialect: settings.mill.dialect, programNo: 4000,
      tool: { toolNo: Number(fin.toolNo), dia: Number(fin.dia), cornerRadius: Number(fin.corner), stickOut: Number(fin.stickOut), ...(Number(fin.holder) > 0 ? { holderDia: Number(fin.holder) } : {}) },
      strategy: fin.strategy, slopeAngle: Number(fin.slope), stepDown: Number(fin.stepDown), scallop: Number(fin.scallop), rasterAngle: Number(fin.angle),
      stockToLeave: Number(fin.leave), tolerance: Number(fin.tol), safeZ: settings.mill.safeZ, cuttingSpeed: settings.mill.millSpeed,
      feedPerTooth: settings.mill.feedPerTooth, flutes: Math.min(settings.mill.flutes, 4), side: rough.side,
    }
  }
  const finishing = useMutation({
    mutationFn: () => camSurfaceApi.finishing(revId, finBody()),
    onError: (e) => toast({ title: 'Finishing was not made', description: apiMessage(e), variant: 'destructive' }),
  })
  const finStl = useMutation({
    mutationFn: (file: File) => camSurfaceApi.finishingStl(file, finBody()),
    onError: (e) => toast({ title: 'Finishing was not made', description: apiMessage(e), variant: 'destructive' }),
  })
  const finResult = finStl.data ?? finishing.data

  const restBody = () => ({ first: { ...roughBody(), programNo: 3000, tool: { ...roughBody().tool, toolNo: Number(rest.toolNo), dia: Number(rest.dia), cornerRadius: 0 } }, second: { ...roughBody(), programNo: 3001 } })
  const restMut = useMutation({
    mutationFn: () => camSurfaceApi.rest(revId, restBody()),
    onError: (e) => toast({ title: 'Rest roughing was not made', description: apiMessage(e), variant: 'destructive' }),
  })
  const restStl = useMutation({
    mutationFn: (file: File) => camSurfaceApi.restStl(file, restBody()),
    onError: (e) => toast({ title: 'Rest roughing was not made', description: apiMessage(e), variant: 'destructive' }),
  })
  const restResult = restStl.data ?? restMut.data

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-md border p-3">
        <p className="flex items-center gap-2 text-sm font-semibold"><RotateCw className="h-4 w-4" />Tilted planes (3+2 axis)</p>
        <p className="text-sm text-muted-foreground">
          Holes and pockets that do not point along the part&apos;s main axis are made with the table turned to a fixed angle for each plane. The angles below
          depend on how YOUR machine is built. Until you set them, the numbers are a stand-in and must not be used on a machine.
        </p>
        <div className="grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <FormField label="Machine type">
            <select aria-label="Machine type" className={SELECT} value={kin.type} onChange={e => setK({ type: e.target.value as CamKinematics['type'] })}>
              <option value="TABLE_TABLE">Table-table (trunnion)</option>
              <option value="HEAD_TABLE">Tilting head + rotary table</option>
            </select>
          </FormField>
          <FormField label="Tilting axis">
            <select aria-label="Tilting axis" className={SELECT} value={kin.tiltAxis} onChange={e => setK({ tiltAxis: e.target.value as 'A' | 'B' })}>
              <option value="A">A (about X)</option>
              <option value="B">B (about Y)</option>
            </select>
          </FormField>
          <FormField label="Tilt travel from (°)"><Input type="number" value={kin.tiltMin} onChange={e => setK({ tiltMin: Number(e.target.value) })} /></FormField>
          <FormField label="Tilt travel to (°)"><Input type="number" value={kin.tiltMax} onChange={e => setK({ tiltMax: Number(e.target.value) })} /></FormField>
          <FormField label="Tilt turns the other way">
            <select aria-label="Tilt direction" className={SELECT} value={kin.tiltSign} onChange={e => setK({ tiltSign: Number(e.target.value) as 1 | -1 })}>
              <option value={1}>No</option><option value={-1}>Yes</option>
            </select>
          </FormField>
          <FormField label="C turns the other way">
            <select aria-label="C direction" className={SELECT} value={kin.turnSign} onChange={e => setK({ turnSign: Number(e.target.value) as 1 | -1 })}>
              <option value={1}>No</option><option value={-1}>Yes</option>
            </select>
          </FormField>
          <FormField label="Tilt zero offset (°)"><Input type="number" value={kin.tiltOffset} onChange={e => setK({ tiltOffset: Number(e.target.value) })} /></FormField>
          <FormField label="C zero offset (°)"><Input type="number" value={kin.turnOffset} onChange={e => setK({ turnOffset: Number(e.target.value) })} /></FormField>
          <FormField label="Holder Ø (mm)"><Input type="number" min={5} value={holder.dia} onChange={e => setHolder(h => ({ ...h, dia: e.target.value }))} /></FormField>
          <FormField label="Tool length out of holder (mm)"><Input type="number" min={10} value={holder.stickOut} onChange={e => setHolder(h => ({ ...h, stickOut: e.target.value }))} /></FormField>
        </div>
        {kin.type === 'HEAD_TABLE' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Your control's lines to tilt the plane on ({A} {B} {C} become the angles)"><Input value={kin.planeOn ?? ''} onChange={e => setK({ planeOn: e.target.value })} /></FormField>
            <FormField label="Your control's line to switch it off"><Input value={kin.planeOff ?? ''} onChange={e => setK({ planeOff: e.target.value })} /></FormField>
          </div>
        )}
        <Button size="sm" disabled={tilted.isPending} onClick={() => tilted.mutate()}><Play className="mr-2 h-4 w-4" />{tilted.isPending ? 'Looking…' : 'Find tilted planes and make the code'}</Button>
        {tilted.data?.warnings.map(w => <p key={w} className="text-sm text-amber-900">{w}</p>)}
        {tilted.data && !tilted.data.planes.length && <p className="text-sm text-muted-foreground">Nothing on this model points away from its main axis, so there is nothing to tilt for.</p>}
        {tilted.data?.planes.map(p => (
          <div key={p.id} className="space-y-2 rounded-md border p-3">
            <p className="text-sm font-semibold">{p.label}{p.angles ? ` · ${p.angles.axis} ${p.angles.tilt}°  C ${p.angles.turn}°` : ''}</p>
            <p className="text-xs text-muted-foreground">
              {p.holes.length} hole(s), {p.pockets} pocket(s){p.angles?.other ? ` · the other way to reach it: ${p.angles.axis} ${p.angles.other.tilt}°  C ${p.angles.other.turn}°` : ''}
            </p>
            {p.refused.length > 0 && (
              <ul className="list-disc space-y-1 rounded-md border border-amber-300 bg-amber-50 py-2 pl-7 pr-3 text-sm text-amber-900">
                {p.refused.map(x => <li key={x}>{x}</li>)}
              </ul>
            )}
            {p.program && (
              <>
                <p className="text-sm">About {p.program.minutes} min · {p.program.tools.join(', ')} · work offset G{p.program.workOffset}</p>
                <CamProgram code={p.program.code} notes={p.program.notes} steps={steps} controller="FANUC" fileName={`${fileName}-${p.id}.nc`} programNo={`${fileName}-${p.id}`} />
              </>
            )}
          </div>
        ))}
      </section>

      <section className="space-y-3 rounded-md border p-3">
        <p className="flex items-center gap-2 text-sm font-semibold"><Box className="h-4 w-4" />3D roughing by level</p>
        <p className="text-sm text-muted-foreground">
          Takes the stock away round the part, one layer at a time, with a flat or bull-nose end mill. Works on any model made of flat, round, conical and
          ball faces, or on an STL file. It cannot cut under an overhang: that stock stays. The top of the part is Z0; face the top first if the real stock is higher.
        </p>
        <div className="grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <FormField label="Cutter Ø (mm)"><Input type="number" min={1} value={rough.dia} onChange={e => r({ dia: e.target.value })} /></FormField>
          <FormField label="Corner radius (0 = flat)"><Input type="number" min={0} value={rough.corner} onChange={e => r({ corner: e.target.value })} /></FormField>
          <FormField label="Tool length out of holder (mm)"><Input type="number" min={5} value={rough.stickOut} onChange={e => r({ stickOut: e.target.value })} /></FormField>
          <FormField label="Holder Ø (mm, to check)"><Input type="number" min={5} placeholder="skip" value={rough.holder} onChange={e => r({ holder: e.target.value })} /></FormField>
          <FormField label="Depth of each layer (mm)"><Input type="number" min={0.1} step="0.1" value={rough.stepDown} onChange={e => r({ stepDown: e.target.value })} /></FormField>
          <FormField label="Width of each pass (% of Ø)"><Input type="number" min={10} max={80} value={rough.stepOver} onChange={e => r({ stepOver: e.target.value })} /></FormField>
          <FormField label="Left on the walls (mm)"><Input type="number" min={0} step="0.1" value={rough.radial} onChange={e => r({ radial: e.target.value })} /></FormField>
          <FormField label="Left over the floors (mm)"><Input type="number" min={0} step="0.1" value={rough.axial} onChange={e => r({ axial: e.target.value })} /></FormField>
          <FormField label="Stock beyond the part (mm)"><Input type="number" min={0} value={rough.margin} onChange={e => r({ margin: e.target.value })} /></FormField>
          <FormField label="Tool number"><Input type="number" min={1} max={99} value={rough.toolNo} onChange={e => r({ toolNo: e.target.value })} /></FormField>
          <FormField label="From end">
            <select aria-label="From end" className={SELECT} value={rough.side} onChange={e => r({ side: e.target.value as 'A' | 'B' })}><option value="A">A</option><option value="B">B</option></select>
          </FormField>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={roughing.isPending} onClick={() => { stl.reset(); roughing.mutate() }}><Play className="mr-2 h-4 w-4" />{roughing.isPending ? 'Making the code…' : 'Rough this model'}</Button>
          <input ref={file} type="file" accept=".stl" className="hidden" aria-label="STL file"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { roughing.reset(); stl.mutate(f) } }} />
          <Button size="sm" variant="outline" disabled={stl.isPending} onClick={() => file.current?.click()}><Upload className="mr-2 h-4 w-4" />{stl.isPending ? 'Reading the STL…' : 'Rough an STL file instead'}</Button>
          <span className="text-xs text-muted-foreground">The STL is read, used and not kept. STL has no units: it is taken as mm.</span>
        </div>
        {result && (
          <div className="space-y-3">
            <Alert variant="destructive"><AlertDescription>Check this code on the control&apos;s graphics and dry run it before cutting metal.</AlertDescription></Alert>
            <div className="grid gap-2 sm:grid-cols-4">
              {([['Layers', result.levels], ['Passes', result.passes], ['Time (min)', result.minutes], ['Closest to the part (mm)', result.checked.minGap]] as const).map(([label, value]) => (
                <div key={label} className="rounded-md border p-2 text-center"><p className="text-xs text-muted-foreground">{label}</p><p className="text-2xl font-semibold">{value}</p></div>
              ))}
            </div>
            <CamProgram key={result.code} code={result.code} notes={result.notes} steps={steps} controller={settings.mill.dialect}
              fileName={`${fileName}-rough.${programExtension(settings.mill.dialect)}`} programNo={`${fileName}-R`} />
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-md border p-3">
        <p className="flex items-center gap-2 text-sm font-semibold"><Layers className="h-4 w-4" />Rest roughing (a smaller cutter after a bigger one)</p>
        <p className="text-sm text-muted-foreground">
          After the big cutter has roughed the part, a smaller one cuts only where stock is still left: corners, narrow places and gaps between passes. It uses the
          cutter, allowances and layer depth set in <b>3D roughing</b> above as the smaller cutter. Here you only say what the first, bigger cutter was.
        </p>
        <div className="grid items-end gap-3 sm:grid-cols-3">
          <FormField label="First (bigger) cutter Ø (mm)"><Input type="number" min={2} value={rest.dia} onChange={e => setRest(x => ({ ...x, dia: e.target.value }))} /></FormField>
          <FormField label="First cutter tool number"><Input type="number" min={1} max={99} value={rest.toolNo} onChange={e => setRest(x => ({ ...x, toolNo: e.target.value }))} /></FormField>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={restMut.isPending} onClick={() => { restStl.reset(); restMut.mutate() }}><Play className="mr-2 h-4 w-4" />{restMut.isPending ? 'Making the code…' : 'Rest-rough this model'}</Button>
          <input ref={restFile} type="file" accept=".stl" className="hidden" aria-label="STL file for rest roughing"
            onChange={(e) => { const file0 = e.target.files?.[0]; e.target.value = ''; if (file0) { restMut.reset(); restStl.mutate(file0) } }} />
          <Button size="sm" variant="outline" disabled={restStl.isPending} onClick={() => restFile.current?.click()}><Upload className="mr-2 h-4 w-4" />{restStl.isPending ? 'Reading the STL…' : 'Use an STL file instead'}</Button>
        </div>
        {restResult && (
          <div className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-4">
              {([['First cutter passes', restResult.first.passes], ['Passes now', restResult.passes], ['Cut now (mm)', restResult.rest.kept], ['Skipped (mm)', restResult.rest.skipped]] as const).map(([label, value]) => (
                <div key={label} className="rounded-md border p-2 text-center"><p className="text-xs text-muted-foreground">{label}</p><p className="text-2xl font-semibold">{value}</p></div>
              ))}
            </div>
            <CamProgram key={restResult.code} code={restResult.code} notes={restResult.notes} steps={steps} controller={settings.mill.dialect}
              fileName={`${fileName}-rest.${settings.mill.dialect === 'SIEMENS' ? 'mpf' : 'nc'}`} programNo={`${fileName}-RR`} />
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-md border p-3">
        <p className="flex items-center gap-2 text-sm font-semibold"><Waves className="h-4 w-4" />3D finishing</p>
        <p className="text-sm text-muted-foreground">
          A ball-nose or bull-nose cutter finishes the roughed part. <b>Steep</b> parts are cut by Z level (the cutter goes round at a fixed height, one layer
          at a time). <b>Gentle</b> parts are cut in straight passes side by side, set apart so the ridge left between them is the height you choose.
          You say from what slope on a part counts as steep. The cutter never goes into the part: every point is measured against the model.
        </p>
        <div className="grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <FormField label="Cutter Ø (mm)"><Input type="number" min={1} value={fin.dia} onChange={e => f({ dia: e.target.value })} /></FormField>
          <FormField label="Corner radius (half Ø = ball)"><Input type="number" min={0.1} step="0.1" value={fin.corner} onChange={e => f({ corner: e.target.value })} /></FormField>
          <FormField label="Tool number"><Input type="number" min={1} max={99} value={fin.toolNo} onChange={e => f({ toolNo: e.target.value })} /></FormField>
          <FormField label="Steep from (° slope)"><Input type="number" min={5} max={85} value={fin.slope} onChange={e => f({ slope: e.target.value })} /></FormField>
          <FormField label="Layer depth on steep parts (mm)"><Input type="number" min={0.05} step="0.1" value={fin.stepDown} onChange={e => f({ stepDown: e.target.value })} /></FormField>
          <FormField label="Ridge height on gentle parts (mm)"><Input type="number" min={0.002} step="0.005" value={fin.scallop} onChange={e => f({ scallop: e.target.value })} /></FormField>
        </div>
        <details className="rounded-md border bg-muted/20 p-2">
          <summary className="cursor-pointer text-sm font-medium">More settings</summary>
          <div className="mt-3 grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <FormField label="What to finish">
              <select aria-label="What to finish" className={SELECT} value={fin.strategy} onChange={e => f({ strategy: e.target.value as CamFinishingBody['strategy'] })}>
                <option value="BOTH">Steep by level, gentle by passes</option>
                <option value="ZLEVEL">By level only</option>
                <option value="SCALLOP">By passes only</option>
              </select>
            </FormField>
            <FormField label="Direction of passes (°)"><Input type="number" min={-90} max={90} value={fin.angle} onChange={e => f({ angle: e.target.value })} /></FormField>
            <FormField label="Leave on the part (mm)"><Input type="number" min={0} step="0.05" value={fin.leave} onChange={e => f({ leave: e.target.value })} /></FormField>
            <FormField label="Path tolerance (mm)"><Input type="number" min={0.002} step="0.005" value={fin.tol} onChange={e => f({ tol: e.target.value })} /></FormField>
            <FormField label="Tool length out of holder (mm)"><Input type="number" min={5} value={fin.stickOut} onChange={e => f({ stickOut: e.target.value })} /></FormField>
            <FormField label="Holder Ø (mm, to check)"><Input type="number" min={5} placeholder="skip" value={fin.holder} onChange={e => f({ holder: e.target.value })} /></FormField>
          </div>
        </details>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={finishing.isPending} onClick={() => { finStl.reset(); finishing.mutate() }}><Play className="mr-2 h-4 w-4" />{finishing.isPending ? 'Making the code…' : 'Finish this model'}</Button>
          <input ref={finFile} type="file" accept=".stl" className="hidden" aria-label="STL file for finishing"
            onChange={(e) => { const file0 = e.target.files?.[0]; e.target.value = ''; if (file0) { finishing.reset(); finStl.mutate(file0) } }} />
          <Button size="sm" variant="outline" disabled={finStl.isPending} onClick={() => finFile.current?.click()}><Upload className="mr-2 h-4 w-4" />{finStl.isPending ? 'Reading the STL…' : 'Use an STL file instead'}</Button>
          <span className="text-xs text-muted-foreground">Finishing can take a minute on a big model.</span>
        </div>
        {finResult && (
          <div className="space-y-3">
            <Alert variant="destructive"><AlertDescription>Check this code on the control&apos;s graphics and dry run it before cutting metal.</AlertDescription></Alert>
            <div className="grid gap-2 sm:grid-cols-5">
              {([['Steep part (%)', finResult.steepShare], ['Layers', finResult.levels], ['Passes', finResult.rasterPasses], ['Time (min)', finResult.minutes], ['Closest to the part (mm)', finResult.checked.minGap]] as const).map(([label, value]) => (
                <div key={label} className="rounded-md border p-2 text-center"><p className="text-xs text-muted-foreground">{label}</p><p className="text-2xl font-semibold">{value}</p></div>
              ))}
            </div>
            <CamProgram key={finResult.code} code={finResult.code} notes={finResult.notes} steps={steps} controller={settings.mill.dialect}
              fileName={`${fileName}-finish.${settings.mill.dialect === 'SIEMENS' ? 'mpf' : 'nc'}`} programNo={`${fileName}-F`} />
          </div>
        )}
      </section>
    </div>
  )
}
