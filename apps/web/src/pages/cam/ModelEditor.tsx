/**
 * The model editor: an overlay saved with the drawing revision, never a change to the customer's file.
 *  - StockPanel (Setup): the blank as a real shape, typed sizes. Used by 3D roughing and the simulator.
 *  - FeaturesPanel (Model): holes, pockets, bosses and edge marks added to the working model, typed or placed by a click
 *    on the model. Holes and pockets reach the by-hand lists as ordinary holes and pockets.
 *  - FixturesPanel (Setup): vice, chuck, jaws and clamps as placed shapes, used by the clearance check and the simulator.
 * Every add, change and delete is saved at once (one document per revision), so the 3D view always shows what is saved.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Crosshair, Pencil, Plus, Trash2, X } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { FormField } from '@/components/shared/FormField'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import {
  camFixtureApi, CAM_EDIT_FIXTURE_KINDS, CAM_STOCK_SHAPES, type CamEditsDoc, type CamFeatureEdit, type CamFixtureEdit, type CamFixtureEditKind, type CamFrame, type CamModelEdits, type CamStockShape,
} from '@/lib/api'
import {
  buildFeature, buildFixture, buildStock, EMPTY_FEATURE, FEATURE_LABEL, featureSummary, fixtureDefaults, fixtureFromLibrary, fixtureSummary,
  formOfFeature, formOfFixture, formOfStock, newEditId, placeFromPoint, stockDefaults, upsert, type FeatureForm, type FeatureType, type FixtureForm, type StockForm,
} from '@/lib/camModelEdit'
import { apiMessage } from '@/lib/errors'
import { Hint, Panel, SELECT } from './CamUi'
import type { ModelEdits, SetPlacer } from './useModelEdits'

/** Loading, error and empty states shared by the three panels */
function Frame({ edits, title, help, children }: { edits: ModelEdits; title: string; help: string; children: (data: CamModelEdits, doc: CamEditsDoc) => ReactNode }) {
  const { query, data, doc } = edits
  return (
    <Panel title={title} help={help}>
      {query.isLoading ? <LoadingSpinner /> : query.error || !data || !doc ? (
        <Alert variant="destructive"><AlertDescription className="flex items-center justify-between gap-2">{apiMessage(query.error)}<Button size="sm" variant="outline" onClick={() => { void query.refetch() }}>Retry</Button></AlertDescription></Alert>
      ) : children(data, doc)}
    </Panel>
  )
}

const field = (label: string, value: string, onChange: (v: string) => void, hint?: string, unit = '') => (
  <FormField label={`${label}${unit ? ` (${unit})` : ''}`} hint={hint}><Input type="text" inputMode="decimal" value={value} onChange={e => onChange(e.target.value)} /></FormField>
)

function Findings({ data }: { data: CamModelEdits }) {
  const rows = [...data.resolved.notes.map(text => ({ level: 'warn' as const, text })), ...data.resolved.findings]
  if (!rows.length) return null
  return (
    <ul className="space-y-1 text-xs">
      {rows.map((f, i) => <li key={i} className={f.level === 'warn' ? 'break-words text-amber-700' : 'break-words text-muted-foreground'}>{f.level === 'warn' ? 'Check: ' : ''}{f.text}</li>)}
    </ul>
  )
}

/* ── Stock ─────────────────────────────────────────────────────────────────────────────────────────── */

export function StockPanel({ edits }: { edits: ModelEdits }) {
  return (
    <Frame edits={edits} title="Stock (the blank)" help="The raw piece the part is cut from. 3D roughing and the simulator start from it. The model file is not changed.">
      {(data, doc) => <StockBody key={data.updatedAt ?? 'none'} edits={edits} data={data} doc={doc} />}
    </Frame>
  )
}

function StockBody({ edits, data, doc }: { edits: ModelEdits; data: CamModelEdits; doc: CamEditsDoc }) {
  const [form, setForm] = useState<StockForm>(() => (doc.stock ? formOfStock(doc.stock) : stockDefaults(data.part)))
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<StockForm>) => { setForm(f => ({ ...f, ...patch })); setError(null) }
  const shape = form.shape
  const submit = () => {
    const built = buildStock(form)
    if ('error' in built) { setError(built.error); return }
    edits.save.mutate({ ...doc, stock: built.value }, { onSuccess: () => toast({ title: 'Stock saved' }) })
  }
  return (
    <div className="space-y-3">
      <p className="break-words text-sm">{data.resolved.stock ? <>Now: <b>{data.resolved.stock.text}</b></> : <span className="text-muted-foreground">No stock is drawn: roughing uses the part's box plus its margin, and the simulator its own automatic stock.</span>}</p>
      <FormField label="Shape">
        <select aria-label="Stock shape" className={SELECT} value={shape} onChange={e => set({ ...stockDefaults(data.part, e.target.value as CamStockShape), shape: e.target.value as CamStockShape })}>
          {CAM_STOCK_SHAPES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        {shape === 'BOX' && <>{field('Width X', form.sizeX, v => set({ sizeX: v }), undefined, 'mm')}{field('Depth Y', form.sizeY, v => set({ sizeY: v }), undefined, 'mm')}</>}
        {(shape === 'CYLINDER' || shape === 'TUBE') && field('Diameter', form.dia, v => set({ dia: v }), undefined, 'mm')}
        {shape === 'TUBE' && field('Bore', form.bore, v => set({ bore: v }), 'The hole through the tube', 'mm')}
        {shape === 'FROM_MODEL' && field('Margin on every side', form.margin, v => set({ margin: v }), 'The part\'s box plus this much', 'mm')}
        {shape !== 'FROM_MODEL' && field('Length along the axis', form.height, v => set({ height: v }), 'Blank = the part\'s length plus the extra on top', 'mm')}
        {shape !== 'FROM_MODEL' && field('Extra on top', form.topExtra, v => set({ topExtra: v }), 'How far it stands above the part', 'mm')}
        {shape !== 'FROM_MODEL' && field('Centre X', form.centerX, v => set({ centerX: v }), undefined, 'mm')}
        {shape !== 'FROM_MODEL' && field('Centre Y', form.centerY, v => set({ centerY: v }), undefined, 'mm')}
      </div>
      {shape === 'OUTLINE' && (
        <FormField label="Corners (X Y, one per line)" hint="Seen from end A, in order round the blank. The sides are straight; the blank is the same shape all the way along.">
          <textarea aria-label="Outline corners" className="min-h-24 w-full rounded-md border border-input bg-background p-2 font-mono text-sm" value={form.outline} onChange={e => set({ outline: e.target.value })} />
        </FormField>
      )}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      <Findings data={data} />
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={edits.busy} onClick={submit}>{edits.busy ? 'Saving…' : 'Save stock'}</Button>
        {doc.stock && <Button variant="outline" disabled={edits.busy} onClick={() => edits.save.mutate({ ...doc, stock: null }, { onSuccess: () => toast({ title: 'Automatic stock is used again' }) })}>Use the automatic stock</Button>}
      </div>
    </div>
  )
}

/* ── Features ──────────────────────────────────────────────────────────────────────────────────────── */

export function FeaturesPanel({ edits, frame, setPlacer }: { edits: ModelEdits; frame: CamFrame | undefined; setPlacer: SetPlacer }) {
  return (
    <Frame edits={edits} title="Add to the model" help="Holes, pockets, bosses and edge marks that are not in the customer's model. They are saved here only; the model file stays as it came.">
      {(data, doc) => <FeaturesBody edits={edits} data={data} doc={doc} frame={frame} setPlacer={setPlacer} />}
    </Frame>
  )
}

function FeaturesBody({ edits, data, doc, frame, setPlacer }: { edits: ModelEdits; data: CamModelEdits; doc: CamEditsDoc; frame: CamFrame | undefined; setPlacer: SetPlacer }) {
  const [form, setForm] = useState<FeatureForm>(EMPTY_FEATURE)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [placing, setPlacing] = useState(false)
  const set = (patch: Partial<FeatureForm>) => { setForm(f => ({ ...f, ...patch })); setError(null) }
  useEffect(() => () => setPlacer(null), [setPlacer])
  const t = form.type
  const positioned = t === 'HOLE' || t === 'POCKET' || t === 'BOSS'
  const listed = new Map(data.resolved.added.map(a => [a.id, a.to]))

  const stopPlacing = () => { setPlacing(false); setPlacer(null) }
  const startPlacing = () => {
    if (!frame) return
    setPlacing(true)
    setPlacer({
      hint: 'Click the face of the model where the feature goes (or use Pick points and edges for a corner or a circle centre, then Use this point).',
      onPoint: (p) => { const at = placeFromPoint(frame, p); setForm(f => ({ ...f, side: at.side, x: String(at.x), y: String(at.y) })); setError(null); stopPlacing() },
    })
  }
  const reset = () => { setForm(EMPTY_FEATURE); setEditing(null); setError(null); stopPlacing() }
  const submit = () => {
    const built = buildFeature(form, editing ?? newEditId())
    if ('error' in built) { setError(built.error); return }
    edits.save.mutate({ ...doc, features: upsert(doc.features, built.value) }, { onSuccess: () => { toast({ title: editing ? 'Feature changed' : 'Feature added' }); reset() } })
  }
  const remove = (f: CamFeatureEdit) => {
    edits.save.mutate({ ...doc, features: doc.features.filter(x => x.id !== f.id) }, { onSuccess: () => { toast({ title: 'Feature deleted' }); if (editing === f.id) reset() } })
  }

  return (
    <div className="space-y-4">
      {doc.features.length === 0 ? <Hint>Nothing added yet. Choose a kind below, give its sizes and press <b>Add to the model</b>.</Hint> : (
        <ul className="divide-y rounded-md border">
          {doc.features.map(f => (
            <li key={f.id} className="flex min-w-0 items-start justify-between gap-2 p-2 text-sm">
              <div className="min-w-0">
                <p className="break-words font-medium">{featureSummary(f)}</p>
                <p className="text-xs text-muted-foreground">{listed.has(f.id) ? <>In the operation lists as <b>{listed.get(f.id)}</b></> : f.type === 'BOSS' ? 'Drawn only: not cut by the programs' : 'A mark: shown on the model, listed here, not cut by the programs'}{f.note ? ` · ${f.note}` : ''}</p>
              </div>
              <div className="flex shrink-0">
                <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="Edit this feature" onClick={() => { setForm(formOfFeature(f)); setEditing(f.id); setError(null) }}><Pencil className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="Delete this feature" disabled={edits.busy} onClick={() => remove(f)}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {doc.features.some(f => f.type === 'HOLE' || f.type === 'POCKET') && <p className="text-xs text-muted-foreground">Added holes and pockets come after the model's own (H{data.part.modelHoles}…, P{data.part.modelPockets}…). Deleting one renumbers the ones after it: check the operations that use them.</p>}
      <Findings data={data} />

      <div className="space-y-3 rounded-md border p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{editing ? 'Change this feature' : 'New feature'}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Kind">
            <select aria-label="Kind of feature" className={SELECT} value={t} disabled={!!editing} onChange={e => set({ type: e.target.value as FeatureType })}>
              {(Object.keys(FEATURE_LABEL) as FeatureType[]).map(k => <option key={k} value={k}>{FEATURE_LABEL[k]}</option>)}
            </select>
          </FormField>
          <FormField label="Side" hint="The end of the part it is on">
            <select aria-label="Side" className={SELECT} value={form.side} onChange={e => set({ side: e.target.value as 'A' | 'B' })}><option value="A">A</option><option value="B">B</option></select>
          </FormField>
        </div>
        {positioned && (
          <div className="space-y-2">
            <div className="grid gap-3 sm:grid-cols-2">{field('X', form.x, v => set({ x: v }), 'Across the part, from its axis', 'mm')}{field('Y', form.y, v => set({ y: v }), 'As seen from the side above', 'mm')}</div>
            <Button type="button" size="sm" variant="outline" disabled={!frame} aria-pressed={placing} onClick={placing ? stopPlacing : startPlacing}>
              <Crosshair className="mr-1 h-4 w-4" />{placing ? 'Click the model… (cancel)' : 'Place by clicking the model'}
            </Button>
          </div>
        )}
        {t === 'HOLE' && <div className="grid gap-3 sm:grid-cols-2">{field('Diameter', form.dia, v => set({ dia: v }), undefined, 'mm')}{field('Depth', form.depth, v => set({ depth: v }), 'Leave blank for a through hole', 'mm')}</div>}
        {(t === 'POCKET' || t === 'BOSS') && (
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Shape"><select aria-label="Shape" className={SELECT} value={form.shape} onChange={e => set({ shape: e.target.value as 'RECT' | 'ROUND' })}><option value="RECT">Rectangle</option><option value="ROUND">Round</option></select></FormField>
            {form.shape === 'ROUND' ? field('Diameter', form.dia, v => set({ dia: v }), undefined, 'mm') : <>{field('Width X', form.width, v => set({ width: v }), undefined, 'mm')}{field('Length Y', form.length, v => set({ length: v }), undefined, 'mm')}{field('Corner radius', form.cornerR, v => set({ cornerR: v }), undefined, 'mm')}</>}
            {t === 'POCKET' ? field('Depth', form.depth, v => set({ depth: v }), undefined, 'mm') : field('Height', form.height, v => set({ height: v }), 'How far it stands out', 'mm')}
          </div>
        )}
        {(t === 'CHAMFER' || t === 'FILLET') && (
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Where" hint="In words, for example: top edge of the flange"><Input value={form.where} maxLength={120} onChange={e => set({ where: e.target.value })} /></FormField>
            {t === 'CHAMFER' ? field('Size', form.size, v => set({ size: v }), undefined, 'mm') : field('Radius', form.radius, v => set({ radius: v }), undefined, 'mm')}
          </div>
        )}
        <FormField label="Note"><Input value={form.note} maxLength={200} onChange={e => set({ note: e.target.value })} /></FormField>
        {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={edits.busy} onClick={submit}><Plus className="mr-1 h-4 w-4" />{edits.busy ? 'Saving…' : editing ? 'Save changes' : 'Add to the model'}</Button>
          {editing && <Button variant="outline" onClick={reset}><X className="mr-1 h-4 w-4" />Cancel</Button>}
        </div>
      </div>
    </div>
  )
}

/* ── Fixtures ──────────────────────────────────────────────────────────────────────────────────────── */

export function FixturesPanel({ edits, frame, setPlacer }: { edits: ModelEdits; frame: CamFrame | undefined; setPlacer: SetPlacer }) {
  return (
    <Frame edits={edits} title="Fixtures (vice, chuck, jaws, clamps)" help="Placed shapes round the part. The clearance check and the simulator treat them as solid. They are saved with this model's setup.">
      {(data, doc) => <FixturesBody edits={edits} data={data} doc={doc} frame={frame} setPlacer={setPlacer} />}
    </Frame>
  )
}

function FixturesBody({ edits, data, doc, frame, setPlacer }: { edits: ModelEdits; data: CamModelEdits; doc: CamEditsDoc; frame: CamFrame | undefined; setPlacer: SetPlacer }) {
  const [form, setForm] = useState<FixtureForm>(() => fixtureDefaults('VICE', data.part))
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [placing, setPlacing] = useState(false)
  const library = useQuery({ queryKey: ['cam-fixtures', 'for-edit'], queryFn: () => camFixtureApi.list(), staleTime: 60_000 })
  const set = (patch: Partial<FixtureForm>) => { setForm(f => ({ ...f, ...patch })); setError(null) }
  useEffect(() => () => setPlacer(null), [setPlacer])
  const stopPlacing = () => { setPlacing(false); setPlacer(null) }
  const startPlacing = () => {
    if (!frame) return
    setPlacing(true)
    setPlacer({
      hint: 'Click the model where the centre of the fixture goes: X and Y are taken from the click.',
      onPoint: (p) => { const at = placeFromPoint(frame, p); setForm(f => ({ ...f, x: String(at.x), y: String(at.side === 'A' ? at.y : -at.y) })); setError(null); stopPlacing() },
    })
  }
  const reset = () => { setForm(fixtureDefaults('VICE', data.part)); setEditing(null); setError(null); stopPlacing() }
  const submit = () => {
    const built = buildFixture(form, editing ?? newEditId())
    if ('error' in built) { setError(built.error); return }
    edits.save.mutate({ ...doc, fixtures: upsert(doc.fixtures, built.value) }, { onSuccess: () => { toast({ title: editing ? 'Fixture changed' : 'Fixture added' }); reset() } })
  }
  const remove = (f: CamFixtureEdit) => {
    edits.save.mutate({ ...doc, fixtures: doc.fixtures.filter(x => x.id !== f.id) }, { onSuccess: () => { toast({ title: 'Fixture deleted' }); if (editing === f.id) reset() } })
  }

  return (
    <div className="space-y-4">
      {doc.fixtures.length === 0 ? <Hint>No fixtures yet. Choose a kind below, check its sizes and press <b>Add the fixture</b>.</Hint> : (
        <ul className="divide-y rounded-md border">
          {doc.fixtures.map(f => (
            <li key={f.id} className="flex min-w-0 items-start justify-between gap-2 p-2 text-sm">
              <div className="min-w-0"><p className="break-words font-medium">{f.name} <span className="font-normal text-muted-foreground">· {CAM_EDIT_FIXTURE_KINDS.find(k => k[0] === f.kind)?.[1]}</span></p><p className="break-words text-xs text-muted-foreground">{fixtureSummary(f)}{f.note ? ` · ${f.note}` : ''}</p></div>
              <div className="flex shrink-0">
                <Button size="icon" variant="ghost" className="h-9 w-9" aria-label={`Edit ${f.name}`} onClick={() => { setForm(formOfFixture(f)); setEditing(f.id); setError(null) }}><Pencil className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" className="h-9 w-9" aria-label={`Delete ${f.name}`} disabled={edits.busy} onClick={() => remove(f)}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Findings data={data} />

      <div className="space-y-3 rounded-md border p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{editing ? 'Change this fixture' : 'New fixture'}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Kind" hint={editing ? undefined : 'Changing the kind fills in typical sizes: replace them with the real ones'}>
            <select aria-label="Kind of fixture" className={SELECT} value={form.kind} onChange={e => { const kind = e.target.value as CamFixtureEditKind; setForm(editing ? { ...form, kind } : fixtureDefaults(kind, data.part)); setError(null) }}>
              {CAM_EDIT_FIXTURE_KINDS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </FormField>
          {library.data && library.data.length > 0 && (
            <FormField label="Sizes from the fixture library" hint="Copies the sizes; the position stays yours">
              <select aria-label="Fixture library" className={SELECT} value="" onChange={(e) => { const fx = library.data?.find(x => x.id === e.target.value); if (fx) { setForm(fixtureFromLibrary(fx, data.part)); setError(null) } }}>
                <option value="">Choose…</option>
                {library.data.map(fx => <option key={fx.id} value={fx.id}>{fx.name}</option>)}
              </select>
            </FormField>
          )}
          <FormField label="Name"><Input value={form.name} maxLength={80} onChange={e => set({ name: e.target.value })} /></FormField>
          <FormField label="Shape"><select aria-label="Fixture shape" className={SELECT} value={form.shape} onChange={e => set({ shape: e.target.value as 'BOX' | 'CYLINDER' })}><option value="BOX">Box</option><option value="CYLINDER">Round</option></select></FormField>
          {form.shape === 'BOX' ? <>{field('Width X', form.sizeX, v => set({ sizeX: v }), undefined, 'mm')}{field('Depth Y', form.sizeY, v => set({ sizeY: v }), undefined, 'mm')}</> : field('Diameter', form.dia, v => set({ dia: v }), undefined, 'mm')}
          {field('Height', form.height, v => set({ height: v }), 'How far it reaches down from its top', 'mm')}
          {field('Centre X', form.x, v => set({ x: v }), undefined, 'mm')}
          {field('Centre Y', form.y, v => set({ y: v }), undefined, 'mm')}
          {field('Top at Z', form.zTop, v => set({ zTop: v }), `Along the axis; the part runs from ${data.part.zMin} to ${data.part.zMax}`, 'mm')}
        </div>
        <Button type="button" size="sm" variant="outline" disabled={!frame} aria-pressed={placing} onClick={placing ? stopPlacing : startPlacing}>
          <Crosshair className="mr-1 h-4 w-4" />{placing ? 'Click the model… (cancel)' : 'Place the centre by clicking the model'}
        </Button>
        <FormField label="Note"><Input value={form.note} maxLength={200} onChange={e => set({ note: e.target.value })} /></FormField>
        {!editing && <p className="text-xs text-muted-foreground">The sizes shown first are typical starting values, not your fixture's. Replace them with the real ones.</p>}
        {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={edits.busy} onClick={submit}><Plus className="mr-1 h-4 w-4" />{edits.busy ? 'Saving…' : editing ? 'Save changes' : 'Add the fixture'}</Button>
          {editing && <Button variant="outline" onClick={reset}><X className="mr-1 h-4 w-4" />Cancel</Button>}
        </div>
      </div>
    </div>
  )
}
