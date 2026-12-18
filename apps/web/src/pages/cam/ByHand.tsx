/**
 * Programming by hand on the model: click holes and pockets, add an operation with your own tool and values, put the
 * operations in order and make the code. VMC work only.
 */
import { lazy, Suspense, useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Play, Plus, Trash2 } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { FormField } from '@/components/shared/FormField'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { camApi, type CamManualKind, type CamManualOperation, type CamRouteStep, type CamZero, type Point3 } from '@/lib/api'
import { isLevelFace, zeroFromClick } from '@/lib/camZero'
import { threadsFor, type CamSettings } from '@/lib/camSettings'
import { apiMessage } from '@/lib/errors'
import { CamProgram } from './CamProgram'
import { PocketMap } from './CamViews'
import { OperationLists } from './OperationLists'
import { LatheByHand } from './LatheByHand'
import { ByHandExtra } from './ByHandExtra'
import { extraSummary, EXTRA_LABELS } from '@/lib/camExtra'
import { Surface3D } from './Surface3D'
import { ToolPicker } from './ToolPicker'
import { CAM_MATERIAL_GROUPS, type CamMaterialGroup, type CamToolKind } from '@/lib/api'
import { ZeroPanel, type ZeroPick } from './ZeroPanel'

const ModelViewer = lazy(() => import('./ModelViewer'))

const KINDS: Record<CamManualKind, string> = { FACE: 'Face milling', MILL: 'Milling (pocket / bore)', SPOT: 'Spot drill', DRILL: 'Drill', TAP: 'Tap', REAM: 'Ream', BORE: 'Fine bore (Fanuc)', CSINK: 'Countersink', CHAMFER: 'Chamfer (edge of pocket / hole)' }
const SELECT = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'
const storeKey = (revId: string) => `cam-by-hand-${revId}`
const load = (revId: string): CamManualOperation[] => {
  try { return JSON.parse(localStorage.getItem(storeKey(revId)) ?? '[]') as CamManualOperation[] } catch { return [] }
}
const LIBRARY_KIND: Record<CamManualKind, CamToolKind> = { FACE: 'FACE_MILL', MILL: 'END_MILL', SPOT: 'DRILL', DRILL: 'DRILL', TAP: 'TAP', REAM: 'REAMER', BORE: 'REAMER', CSINK: 'CHAMFER_MILL', CHAMFER: 'CHAMFER_MILL' }
const kindName = (k: CamManualOperation['kind']) => (k in KINDS ? KINDS[k as CamManualKind] : EXTRA_LABELS[k as keyof typeof EXTRA_LABELS])
const optional = (v: string) => (v.trim() === '' ? undefined : Number(v))

export function ByHand({ revId, fileName, settings, steps }: { revId: string; fileName: string; settings: CamSettings; steps: CamRouteStep[] | null }) {
  const { data: shape } = useQuery({ queryKey: ['cam-shape', revId], queryFn: () => camApi.shape(revId) })
  const features = shape?.features ?? []
  const [chosen, setChosen] = useState<string[]>([])
  const [ops, setOps] = useState<CamManualOperation[]>(() => load(revId))
  const [form, setForm] = useState({ kind: 'DRILL' as CamManualKind, toolNo: '', toolDia: '', rpm: '', feed: '', thread: '', side: 'A' as 'A' | 'B', stock: '1', peck: '', dwell: '', shift: '0.5', csDia: '', left: false, chamfer: '1', walls: false })
  const [offset, setOffset] = useState(54)
  const [conventional, setConventional] = useState(false)
  const [material, setMaterial] = useState<CamMaterialGroup>('P')
  const [zero, setZero] = useState<CamZero>({})
  const [zeroPick, setZeroPick] = useState<ZeroPick>(null)
  const [pickedPoint, setPickedPoint] = useState<Point3 | null>(null)
  const set = (patch: Partial<typeof form>) => setForm(f => ({ ...f, ...patch }))
  useEffect(() => { try { localStorage.setItem(storeKey(revId), JSON.stringify(ops)) } catch { /* not kept */ } }, [revId, ops])

  const make = useMutation({
    mutationFn: () => camApi.manual(revId, { style: settings.style, mill: { ...settings.mill, workOffset: offset, ...(conventional ? { conventional: true } : {}) }, operations: ops, zero }),
    onError: (e) => toast({ title: 'Could not make the code', description: apiMessage(e), variant: 'destructive' }),
  })
  const change = (next: CamManualOperation[]) => { setOps(next); make.reset() }
  const changeZero = (z: CamZero) => { setZero(z); make.reset() }

  const toggle = (id: string) => setChosen(c => (c.includes(id) ? c.filter(x => x !== id) : [...c, id]))
  const picked = features.filter(f => chosen.includes(f.id))
  const threads = threadsFor(picked.find(f => f.dia !== null)?.dia ?? 0)
  const thread = threads.find(t => t.name === form.thread)
  const nextTool = Math.max(0, ...ops.map(o => o.toolNo)) + 1
  const needsDia = form.kind === 'MILL' || form.kind === 'FACE' || form.kind === 'CHAMFER'
  const missing = form.kind !== 'FACE' && !chosen.length ? 'Click a hole or pocket on the model first'
    : needsDia && !Number(form.toolDia) ? 'Give the cutter diameter'
      : form.kind === 'CSINK' && !Number(form.csDia) ? 'Give the countersink diameter'
      : form.kind === 'TAP' && !thread ? 'Choose the thread' : null

  const add = () => {
    change([...ops, {
      kind: form.kind, features: form.kind === 'FACE' ? [] : chosen, toolNo: optional(form.toolNo) ?? nextTool,
      toolDia: needsDia ? Number(form.toolDia) : undefined, rpm: optional(form.rpm), feed: optional(form.feed),
      ...(form.kind === 'TAP' && thread ? { thread: { name: thread.name, pitch: thread.pitch } } : {}),
      ...(form.kind === 'FACE' ? { side: form.side, stock: Number(form.stock) || 0 } : {}),
      ...(form.kind === 'CHAMFER' ? { chamfer: Number(form.chamfer) || 1 } : {}),
      ...(form.kind === 'MILL' && form.walls ? { walls: true } : {}),
      ...(form.kind === 'DRILL' ? { peck: optional(form.peck) } : {}),
      ...(form.kind === 'BORE' ? { shift: optional(form.shift), dwell: optional(form.dwell) } : {}),
      ...(form.kind === 'CSINK' ? { csDia: Number(form.csDia), dwell: optional(form.dwell) } : {}),
      ...(form.kind === 'REAM' ? { dwell: optional(form.dwell) } : {}),
      ...(form.kind === 'TAP' && form.left ? { leftHand: true } : {}),
    }])
    setChosen([])
    set({ toolNo: '' })
  }
  const move = (i: number, by: number) => {
    const next = [...ops]
    next.splice(i + by, 0, ...next.splice(i, 1))
    change(next)
  }
  const nameOf = (id: string) => features.find(f => f.id === id)?.label ?? id

  return (
    <div className="space-y-4">
      {shape?.frame.turned && <LatheByHand revId={revId} fileName={fileName} settings={settings} steps={steps} />}
      <p className="text-sm text-muted-foreground">{shape?.frame.turned ? 'Milling and drilling on the same part. ' : ''}1. Click holes or pockets on the model. 2. Add an operation. 3. Put them in order and make the code..</p>
      <Suspense fallback={<LoadingSpinner />}>
        <ModelViewer revId={revId} select={{ faces: zeroPick ? [] : picked.flatMap(f => f.faces), onPoint: setPickedPoint, onFace: (face, at) => {
          if (zeroPick && shape) {
            const level = isLevelFace(shape.faces[face].kind, shape.faces[face].d, shape.frame)
            changeZero({ ...zero, [zeroPick]: zeroFromClick(shape.frame, at, zeroPick, level) })
            toast({ title: `Work zero set on side ${zeroPick}`, description: level ? 'X0 Y0 at the click, Z0 at that flat face.' : 'X0 Y0 at the click. That face is not flat across the axis, so Z0 stays as it was.' })
            setZeroPick(null)
            return
          }
          const hit = features.find(f => f.faces.includes(face)); if (hit) toggle(hit.id); else toast({ title: 'No hole or pocket on that face' }) } }} />
      </Suspense>

      <div className="rounded-md border p-3">
        <p className="mb-2 text-sm font-semibold">Holes and pockets ({chosen.length} chosen)</p>
        {!features.length ? <p className="text-sm text-muted-foreground">No holes or pockets were found on this model.</p> : (
          <ul className="grid max-h-48 gap-1 overflow-y-auto sm:grid-cols-2">
            {features.map(f => (
              <li key={f.id}><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={chosen.includes(f.id)} onChange={() => toggle(f.id)} />{f.label} · side {f.side}</label></li>
            ))}
          </ul>
        )}
      </div>

      <OperationLists revId={revId} kind="VMC" current={ops.length ? { style: settings.style, mill: { ...settings.mill, workOffset: offset }, operations: ops, zero } : null}
        onLoad={(p) => { change(p.operations); changeZero(p.zero ?? {}); if (p.mill.workOffset) setOffset(p.mill.workOffset) }} />
      <ZeroPanel zero={zero} onChange={changeZero} features={features} block={!shape?.frame.turned} picking={zeroPick} onPick={setZeroPick} point={pickedPoint}
        onUsePoint={side => { if (!shape || !pickedPoint) return; changeZero({ ...zero, [side]: zeroFromClick(shape.frame, pickedPoint, side, true) }); toast({ title: `Work zero set on side ${side}`, description: 'X0 Y0 and Z0 at the point you picked.' }) }} />

      <div className="flex items-center gap-2 text-sm">
        <label htmlFor="work-offset">Work offset</label>
        <select id="work-offset" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={offset} onChange={e => { setOffset(Number(e.target.value)); make.reset() }}>
          {[54, 55, 56, 57, 58, 59].map(n => <option key={n} value={n}>G{n}</option>)}
        </select>
        <span className="text-xs text-muted-foreground">Set the offset on the machine to the work zero above (normally the part axis and the outer face).</span>
      </div>

      <div className="rounded-md border p-3">
        <p className="mb-2 text-sm font-semibold">New operation</p>
        <div className="grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <FormField label="Operation">
            <select aria-label="Operation" className={SELECT} value={form.kind} onChange={e => set({ kind: e.target.value as CamManualKind })}>
              {Object.entries(KINDS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </FormField>
          <FormField label="Tool number"><Input type="number" min={1} max={99} placeholder={String(nextTool)} value={form.toolNo} onChange={e => set({ toolNo: e.target.value })} /></FormField>
          {needsDia && <FormField label={form.kind === 'CHAMFER' ? 'Tool tip Ø (mm)' : 'Cutter Ø (mm)'}><Input type="number" min={1} value={form.toolDia} onChange={e => set({ toolDia: e.target.value })} /></FormField>}
          {form.kind === 'TAP' && (
            <FormField label="Thread">
              <select aria-label="Thread" className={SELECT} value={form.thread} onChange={e => set({ thread: e.target.value })}>
                <option value="">{threads.length ? 'Choose' : 'Choose a hole first'}</option>
                {threads.map(t => <option key={t.name} value={t.name}>{t.name}</option>)}
              </select>
            </FormField>
          )}
          {form.kind === 'FACE' && (
            <>
              <FormField label="Side"><select aria-label="Side" className={SELECT} value={form.side} onChange={e => set({ side: e.target.value as 'A' | 'B' })}><option value="A">A</option><option value="B">B</option></select></FormField>
              <FormField label="Stock to remove (mm)"><Input type="number" min={0} value={form.stock} onChange={e => set({ stock: e.target.value })} /></FormField>
            </>
          )}
          {form.kind === 'CHAMFER' && <FormField label="Chamfer width (mm)"><Input type="number" min={0.1} step="0.1" value={form.chamfer} onChange={e => set({ chamfer: e.target.value })} /></FormField>}
          {form.kind === 'MILL' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.walls} onChange={e => set({ walls: e.target.checked })} />Contour only (finish the walls)</label>}
          {form.kind === 'DRILL' && <FormField label="Peck depth (mm)"><Input type="number" placeholder="auto" value={form.peck} onChange={e => set({ peck: e.target.value })} /></FormField>}
          {form.kind === 'CSINK' && <FormField label="Countersink Ø (90°)"><Input type="number" min={1} value={form.csDia} onChange={e => set({ csDia: e.target.value })} /></FormField>}
          {form.kind === 'BORE' && <FormField label="Shift at the bottom (mm)"><Input type="number" min={0} step="0.1" value={form.shift} onChange={e => set({ shift: e.target.value })} /></FormField>}
          {(form.kind === 'BORE' || form.kind === 'CSINK' || form.kind === 'REAM') && <FormField label="Dwell (s)"><Input type="number" min={0} placeholder="0" value={form.dwell} onChange={e => set({ dwell: e.target.value })} /></FormField>}
          {form.kind === 'TAP' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.left} onChange={e => set({ left: e.target.checked })} />Left-hand thread</label>}
          <FormField label="Speed (rpm)"><Input type="number" placeholder="auto" value={form.rpm} onChange={e => set({ rpm: e.target.value })} /></FormField>
          {form.kind !== 'TAP' && <FormField label="Feed (mm/min)"><Input type="number" placeholder="auto" value={form.feed} onChange={e => set({ feed: e.target.value })} /></FormField>}
        </div>
        <details className="mt-3 rounded-md border p-2 text-sm">
          <summary className="cursor-pointer font-medium">Take the tool from the CAM tool library (optional)</summary>
          <div className="mt-2 space-y-2">
            <FormField label="Work material">
              <select aria-label="Work material" className={SELECT} value={material} onChange={e => setMaterial(e.target.value as CamMaterialGroup)}>
                {CAM_MATERIAL_GROUPS.map(([g, label]) => <option key={g} value={g}>{g} · {label}</option>)}
              </select>
            </FormField>
            <ToolPicker kinds={[LIBRARY_KIND[form.kind]]} materialGroup={material}
              featureKind={picked.some(f => f.kind === 'POCKET') ? 'POCKET' : 'HOLE'} featureMm={picked.find(f => f.dia !== null)?.dia ?? undefined}
              onPick={(tool, hint) => {
                if (!tool) return
                const dia = form.kind === 'CHAMFER' ? tool.tipDiameterMm : tool.diameterMm
                set({
                  ...(tool.toolNumber ? { toolNo: String(tool.toolNumber) } : {}),
                  ...(needsDia && dia ? { toolDia: String(Number(dia)) } : {}),
                  ...(hint?.rpm ? { rpm: String(Math.round(hint.rpm)) } : {}),
                  ...(hint?.feedMmPerMin && form.kind !== 'TAP' ? { feed: String(Math.round(hint.feedMmPerMin)) } : {}),
                })
              }} />
          </div>
        </details>
        <div className="mt-3 flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={!!missing} onClick={add}><Plus className="mr-1 h-3.5 w-3.5" />Add operation</Button>
          {missing && <span className="text-xs text-muted-foreground">{missing}</span>}
        </div>
      </div>

      <ByHandExtra chosen={chosen} nextTool={nextTool} conventional={conventional} onConventional={(v) => { setConventional(v); make.reset() }}
        onAdd={(op) => { change([...ops, op]); setChosen([]) }} />

      {ops.length > 0 && (
        <div className="rounded-md border p-3">
          <p className="mb-2 text-sm font-semibold">Operations, in cutting order</p>
          <ol className="divide-y">
            {ops.map((o, i) => (
              <li key={i} className="flex items-start gap-2 py-2 text-sm">
                <span className="w-6 text-muted-foreground">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{kindName(o.kind)} · T{o.toolNo}{o.toolDia ? ` · Ø${o.toolDia}` : ''}{o.walls ? ' · contour only' : ''}{o.chamfer ? ` · chamfer ${o.chamfer}` : ''}{o.thread ? ` · ${o.thread.name}${o.leftHand ? ' (left hand)' : ''}` : ''}{o.csDia ? ` · Ø${o.csDia} countersink` : ''}{o.peck ? ` · peck ${o.peck}` : ''}{o.shift ? ` · shift ${o.shift}` : ''}{o.dwell ? ` · dwell ${o.dwell}s` : ''}{o.rpm ? ` · ${o.rpm} rpm` : ''}{o.feed ? ` · F${o.feed}` : ''}{extraSummary(o) ? ` · ${extraSummary(o)}` : ''}</p>
                  <p className="text-xs text-muted-foreground">{o.kind === 'FACE' ? `Side ${o.side}, ${o.stock} mm stock` : (o.features.map(nameOf).join('; ') || (o.kind === 'ENGRAVE' ? `outer face of side ${o.side}` : ''))}</p>
                </div>
                <Button size="icon" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" aria-label="Move down" disabled={i === ops.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" aria-label="Remove operation" onClick={() => change(ops.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
              </li>
            ))}
          </ol>
          <Button className="mt-3" disabled={make.isPending} onClick={() => make.mutate()}><Play className="mr-2 h-4 w-4" />{make.isPending ? 'Making the code…' : 'Make code from these operations'}</Button>
          <p className="mt-1 text-xs text-muted-foreground">The list is kept on this computer only. Save the code to a route step to keep it in the system.</p>
        </div>
      )}

      {make.data && (
        <>
          <Alert variant="destructive"><AlertDescription>Check this code on the control&apos;s graphics and dry run it before cutting metal.</AlertDescription></Alert>
          {make.data.programs.map(p => (
            <div key={p.side} className="space-y-2">
              <p className="text-sm"><b>Side {p.side}</b> · about {p.minutes} min · {p.tools.join(', ')}</p>
              <PocketMap outlines={p.outlines} paths={p.paths} />
              <CamProgram key={p.code} code={p.code} notes={p.notes} steps={steps} controller={settings.mill.dialect}
                fileName={`${fileName}-hand-${p.side}.${settings.mill.dialect === 'SIEMENS' ? 'mpf' : 'nc'}`} programNo={`${fileName}-H${p.side}`} />
            </div>
          ))}
        </>
      )}

      <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm font-semibold">3D roughing (Z-level) and tilted work planes (3+2)</summary>
        <div className="mt-3"><Surface3D revId={revId} fileName={fileName} settings={settings} steps={steps} /></div>
      </details>
    </div>
  )
}
