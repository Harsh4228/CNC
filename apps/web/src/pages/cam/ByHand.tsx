/**
 * Operations step, milling and drilling: the ordered list on the left (compact cards), the one editor on the right with
 * only the fields of the chosen kind (Tool, Cutting values, Advanced). Holes and pockets are clicked on the 3D model, which
 * stays beside this panel. Rare work (more operations, saved lists, 3D roughing and tilted planes) is folded away.
 */
import { useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Box, CircleDot, Circle, Cylinder, Drill, Hash, Layers, Play, Plus, Ruler, Scan, Square, Trash2, Type, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { CAM_MATERIAL_GROUPS, type CamExtraKind, type CamPlanarKind, type CamManualKind, type CamManualOperation, type CamMaterialGroup, type CamVmcPayload, type CamRouteStep, type CamToolKind } from '@/lib/api'
import { EXTRA_LABELS } from '@/lib/camExtra'
import { threadsFor, type CamSettings } from '@/lib/camSettings'
import { buildOperation, COMMON_KINDS, EMPTY_OPERATION, fieldsFor, KIND_HELP, KIND_LABELS, kindName, missingFor, operationSummary, operationTarget, type FieldKey, type OperationForm } from '@/lib/camWorkspace'
import { buildTransform, EMPTY_TRANSFORM, transformSummary, type TransformForm } from '@/lib/camHandMore'
import { ByHandExtra } from './ByHandExtra'
import { ByHandPlanar } from './ByHandPlanar'
import { PLANAR_LABELS } from '@/lib/camPlanar'
import { FeatureOrder, MoreSetup, ToolUseList, TransformFields } from './ByHandMore'
import { ByHandMillOptions } from './ByHandMillOptions'
import { Fold, Help, Hint, Panel, SELECT } from './CamUi'
import { OperationLists } from './OperationLists'
import { Surface3D } from './Surface3D'
import { ToolPicker } from './ToolPicker'
import type { HandState } from './useHandState'

const LIBRARY_KIND: Record<CamManualKind, CamToolKind> = { FACE: 'FACE_MILL', MILL: 'END_MILL', SPOT: 'DRILL', DRILL: 'DRILL', TAP: 'TAP', REAM: 'REAMER', BORE: 'REAMER', CSINK: 'CHAMFER_MILL', CHAMFER: 'CHAMFER_MILL' }
const ICONS: Record<string, typeof Drill> = {
  FACE: Layers, MILL: Square, SPOT: CircleDot, DRILL: Drill, TAP: Hash, REAM: Circle, BORE: Scan, CSINK: Cylinder, CHAMFER: Ruler,
  THREAD_MILL: Hash, DEEP_DRILL: Drill, REST: Square, ENGRAVE: Type, BACK_BORE: Scan, GUN_DRILL: Drill,
  PLAN_CONTOUR: Square, PLAN_FACE: Layers, FLOOR_CLEAN: Layers,
}
const isExtra = (k: string): k is CamExtraKind => k in EXTRA_LABELS
const isPlanar = (k: string): k is CamPlanarKind => k in PLANAR_LABELS

export function ByHand({ revId, fileName, settings, steps, hand }: { revId: string; fileName: string; settings: CamSettings; steps: CamRouteStep[] | null; hand: HandState }) {
  const { features, chosen, setChosen, toggle, picked, ops, change, move, make } = hand
  const [kind, setKind] = useState<CamManualKind | CamExtraKind | CamPlanarKind>('DRILL')
  const [form, setForm] = useState<OperationForm>(EMPTY_OPERATION)
  const [material, setMaterial] = useState<CamMaterialGroup>('P')
  const [tf, setTf] = useState<TransformForm>(EMPTY_TRANSFORM)
  const [pickedLife, setPickedLife] = useState<number | null>(null)
  const built = buildTransform(tf)
  const set = (patch: Partial<OperationForm>) => setForm(f => ({ ...f, ...patch }))
  const nextTool = Math.max(0, ...ops.map(o => o.toolNo)) + 1
  const nameOf = (id: string) => features.find(f => f.id === id)?.label ?? id

  const common = isExtra(kind) || isPlanar(kind) ? null : kind
  const f = { ...form, kind: common ?? form.kind }
  const threads = threadsFor(picked.find(x => x.dia !== null)?.dia ?? 0)
  const thread = threads.find(t => t.name === form.thread)
  const missing = common ? missingFor(f, chosen.length, !!thread) ?? ('error' in built ? built.error : null) : null
  const add = () => {
    if (!common) return
    if ('error' in built) return
    const op = { ...buildOperation(f, chosen, nextTool, thread), ...built.fields }
    if (pickedLife) hand.setLife(op.toolNo, pickedLife)
    change([...ops, op])
    setChosen([])
    set({ toolNo: '' })
  }
  const groups = common ? fieldsFor(common) : null

  const num = (key: 'toolNo' | 'toolDia' | 'rpm' | 'feed' | 'stock' | 'peck' | 'shift' | 'dwell' | 'csDia' | 'chamfer', label: string, props: { min?: number; step?: string; placeholder?: string; hint?: string } = {}) => (
    <FormField key={key} label={label} hint={props.hint}><Input type="number" inputMode="decimal" min={props.min} step={props.step} placeholder={props.placeholder} value={form[key]} onChange={e => set({ [key]: e.target.value })} /></FormField>
  )
  const check = (key: 'walls' | 'left', label: string) => (
    <label key={key} className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={form[key]} onChange={e => set({ [key]: e.target.checked })} />{label}</label>
  )
  const render = (key: FieldKey): ReactNode => {
    switch (key) {
      case 'toolNo': return num('toolNo', 'Tool number', { min: 1, placeholder: String(nextTool), hint: 'The tool pocket number on the machine' })
      case 'toolDia': return num('toolDia', f.kind === 'CHAMFER' ? 'Tool tip Ø (mm)' : 'Cutter Ø (mm)', { min: 1 })
      case 'thread': return (
        <FormField key={key} label="Thread" hint={threads.length ? undefined : 'Click a hole first'}>
          <select aria-label="Thread" className={SELECT} value={form.thread} onChange={e => set({ thread: e.target.value })}>
            <option value="">{threads.length ? 'Choose' : 'Choose a hole first'}</option>
            {threads.map(t => <option key={t.name} value={t.name}>{t.name}</option>)}
          </select>
        </FormField>
      )
      case 'csDia': return num('csDia', 'Countersink Ø (90°)', { min: 1 })
      case 'side': return <FormField key={key} label="Side"><select aria-label="Side" className={SELECT} value={form.side} onChange={e => set({ side: e.target.value as 'A' | 'B' })}><option value="A">A</option><option value="B">B</option></select></FormField>
      case 'stock': return num('stock', 'Stock to remove (mm)', { min: 0 })
      case 'chamfer': return num('chamfer', 'Chamfer width (mm)', { min: 0.1, step: '0.1' })
      case 'walls': return check('walls', 'Contour only (finish the walls)')
      case 'rpm': return num('rpm', 'Speed (rpm)', { placeholder: 'auto', hint: 'Spindle turns per minute' })
      case 'feed': return num('feed', 'Feed (mm/min)', { placeholder: 'auto', hint: 'How fast the tool moves' })
      case 'peck': return num('peck', 'Peck depth (mm)', { placeholder: 'auto', hint: 'Drills this deep, then lifts to clear chips' })
      case 'shift': return num('shift', 'Shift at the bottom (mm)', { min: 0, step: '0.1', hint: 'Moves the bar off the wall before it lifts' })
      case 'dwell': return num('dwell', 'Dwell (s)', { min: 0, placeholder: '0', hint: 'Pause at the bottom' })
      case 'leftHand': return check('left', 'Left-hand thread')
    }
  }

  return (
    <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(13rem,16rem)_minmax(0,1fr)]">
      <Panel title={`Operations (${ops.length})`} help="Cut in this order, top to bottom." className="self-start">
        {ops.length === 0 ? <Hint>Nothing yet. Click a hole or pocket on the model, then press <b>Add operation</b>.</Hint> : (
          <ol className="space-y-2">
            {ops.map((o: CamManualOperation, i) => {
              const Icon = ICONS[o.kind] ?? Box
              return (
                <li key={i} className="rounded-md border bg-background p-2 text-sm">
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted"><Icon className="h-4 w-4" aria-hidden /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{i + 1}. {kindName(o.kind)}</p>
                      <p className="text-xs text-muted-foreground">T{o.toolNo}{operationSummary(o) ? ` · ${operationSummary(o)}` : ''}</p>
                      <p className="line-clamp-2 text-xs text-muted-foreground">{operationTarget(o, nameOf)}</p>
                      {transformSummary(o) && <p className="text-xs text-muted-foreground">{transformSummary(o)}</p>}
                    </div>
                  </div>
                  <div className="mt-1 flex justify-end">
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Move down" disabled={i === ops.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Remove operation" onClick={() => change(ops.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                </li>
              )
            })}
          </ol>
        )}
        {ops.length > 0 && (
          <div className="mt-3 space-y-1">
            <Button className="w-full" disabled={make.isPending} onClick={() => make.mutate()}><Play className="mr-2 h-4 w-4" />{make.isPending ? 'Making the code…' : 'Make code from these operations'}</Button>
            <p className="text-xs text-muted-foreground">The list is kept on this computer only. Save it under Saved lists to keep it in the system.</p>
            <ToolUseList use={make.data?.toolUse} />
          </div>
        )}
      </Panel>

      <div className="min-w-0 space-y-4">
        <Panel title="Add an operation" help="Pick the kind of work; only the values it needs are shown.">
          <div className="space-y-4">
            <FormField label="Kind of operation" hint={common ? KIND_HELP[common] : 'Rarely needed work, set up below.'}>
              <select aria-label="Operation" className={SELECT} value={kind} onChange={e => setKind(e.target.value as typeof kind)}>
                <optgroup label="Common">{COMMON_KINDS.map(k => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}</optgroup>
                <optgroup label="More operations">{(Object.keys(EXTRA_LABELS) as CamExtraKind[]).map(k => <option key={k} value={k}>{EXTRA_LABELS[k]}</option>)}</optgroup>
                <optgroup label="Planar milling">{(Object.keys(PLANAR_LABELS) as CamPlanarKind[]).map(k => <option key={k} value={k}>{PLANAR_LABELS[k]}</option>)}</optgroup>
              </select>
            </FormField>

            <div>
              <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Holes and pockets <Help text="Click them on the 3D model, or tick them in the list. Face milling needs none." /></p>
              {picked.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1">
                  {picked.map(p => (
                    <button key={p.id} type="button" onClick={() => toggle(p.id)} aria-label={`Drop ${p.label}`} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-1 text-xs text-primary">{p.label}<X className="h-3 w-3" /></button>
                  ))}
                  <Button size="sm" variant="ghost" onClick={() => setChosen([])}>Clear</Button>
                </div>
              ) : <p className="text-sm text-muted-foreground">{features.length ? 'None chosen. Click one on the model.' : 'No holes or pockets were found on this model.'}</p>}
              {picked.length > 1 && <Fold title="Order, pattern and mirror" summary="optional" className="mt-2"><div className="space-y-3"><FeatureOrder chosen={chosen} features={features} setChosen={setChosen} /><TransformFields form={tf} onChange={setTf} /></div></Fold>}
              {picked.length === 1 && <Fold title="Pattern and mirror" summary="optional" className="mt-2"><TransformFields form={tf} onChange={setTf} /></Fold>}
              {'error' in built && <p role="alert" className="text-xs text-red-700">{built.error}. Fix it, or set the pattern to None, before adding.</p>}
              {features.length > 0 && (
                <details className="mt-1 text-sm">
                  <summary className="cursor-pointer text-xs text-muted-foreground">Choose from a list ({features.length})</summary>
                  <ul className="mt-1 grid max-h-40 gap-1 overflow-y-auto sm:grid-cols-2">
                    {features.map(x => <li key={x.id}><label className="flex min-h-8 items-center gap-2"><input type="checkbox" checked={chosen.includes(x.id)} onChange={() => toggle(x.id)} />{x.label} · side {x.side}</label></li>)}
                  </ul>
                </details>
              )}
            </div>

            {groups && (
              <>
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tool</p>
                  <div className="grid gap-3 sm:grid-cols-2">{groups.tool.map(render)}</div>
                  <Fold title="Take the tool from the tool library" className="mt-3">
                    <div className="space-y-2">
                      <FormField label="Work material">
                        <select aria-label="Work material" className={SELECT} value={material} onChange={e => setMaterial(e.target.value as CamMaterialGroup)}>
                          {CAM_MATERIAL_GROUPS.map(([g, label]) => <option key={g} value={g}>{g} · {label}</option>)}
                        </select>
                      </FormField>
                      <ToolPicker kinds={[LIBRARY_KIND[f.kind]]} materialGroup={material}
                        featureKind={picked.some(x => x.kind === 'POCKET') ? 'POCKET' : 'HOLE'} featureMm={picked.find(x => x.dia !== null)?.dia ?? undefined}
                        onPick={(tool, hint) => {
                          setPickedLife(tool?.lifeMinutes ?? null)
                          if (!tool) return
                          const dia = f.kind === 'CHAMFER' ? tool.tipDiameterMm : tool.diameterMm
                          set({
                            ...(tool.toolNumber ? { toolNo: String(tool.toolNumber) } : {}),
                            ...(groups.tool.includes('toolDia') && dia ? { toolDia: String(Number(dia)) } : {}),
                            ...(hint?.rpm ? { rpm: String(Math.round(hint.rpm)) } : {}),
                            ...(hint?.feedMmPerMin && f.kind !== 'TAP' ? { feed: String(Math.round(hint.feedMmPerMin)) } : {}),
                          })
                        }} />
                    </div>
                  </Fold>
                </div>
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Cutting values</p>
                  <div className="grid gap-3 sm:grid-cols-2">{groups.cutting.map(render)}</div>
                </div>
                {groups.advanced.length > 0 && (
                  <Fold title="Advanced"><div className="grid gap-3 sm:grid-cols-2">{groups.advanced.map(render)}</div></Fold>
                )}
                {f.kind === 'MILL' && (
                  <Fold title="Advanced milling" summary="entry, lead-in, G41 / G42, slots"><ByHandMillOptions form={form} set={set} dialect={settings.mill.dialect === 'SIEMENS' ? 'SIEMENS' : 'FANUC'} /></Fold>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" disabled={!!missing} onClick={add}><Plus className="mr-1 h-4 w-4" />Add operation</Button>
                  {missing && <span className="text-xs text-muted-foreground">{missing}</span>}
                </div>
              </>
            )}
            {isPlanar(kind) && <ByHandPlanar kind={kind} chosen={chosen} features={features} nextTool={nextTool} onAdd={(op) => { change([...ops, op]); setChosen([]) }} />}
            {!common && !isPlanar(kind) && <ByHandExtra kind={kind as CamExtraKind} chosen={chosen} nextTool={nextTool} onAdd={(op) => { if ('error' in built) return; change([...ops, { ...op, ...built.fields }]); setChosen([]) }} />}
          </div>
        </Panel>

        <Fold title="Safe height, milling direction and machine limits" summary="per side, time and tool life">
          <MoreSetup form={hand.more} onChange={hand.changeMore} />
        </Fold>
        <Fold title="Saved lists" summary="keep, copy to another model, templates">
          <OperationLists revId={revId} kind="VMC" current={ops.length ? { style: settings.style, mill: { ...settings.mill, workOffset: hand.offset }, operations: ops, zero: hand.zero } : null}
            onLoad={(p) => { const v = p as CamVmcPayload; change(v.operations); hand.changeZero(v.zero ?? {}); if (v.mill.workOffset) hand.changeOffset(v.mill.workOffset) }} />
        </Fold>
        <Fold title="3D roughing and tilted planes (3+2)" summary="rarely needed">
          <Surface3D revId={revId} fileName={fileName} settings={settings} steps={steps} />
        </Fold>
      </div>
    </div>
  )
}
