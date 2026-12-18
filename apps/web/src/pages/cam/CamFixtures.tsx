/** CAM fixtures: the shop's chucks, jaws, vices and tool holders with the sizes the collision check uses. Add one from the
 * public reference list (with its source and how far to trust it) or type your own measured sizes. */
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Plus, Ruler } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { DataTable } from '@/components/shared/DataTable'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { PageHeader } from '@/components/shared/PageHeader'
import { MeasuredSizes } from './MeasuredSizes'
import { usePermissions } from '@/hooks/usePermissions'
import {
  CAM_FIXTURE_KINDS, CAM_FIXTURE_SIZE_KEYS, CAM_FIXTURE_SIZE_LABEL, camFixtureApi, type CamFixture, type CamFixtureKind, type CamFixtureSizeKey,
  type CamReference, type CamReferencePreset,
} from '@/lib/api'
import { apiMessage } from '@/lib/errors'

const SELECT = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'
const kindLabel = (k: string) => CAM_FIXTURE_KINDS.find(x => x[0] === k)?.[1] ?? k
const CONFIDENCE: Record<string, string> = { high: 'From the maker\'s catalog', medium: 'Catalog, fairly sure', low: 'Typical value, check before use' }
const txt = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(Number(v)))
const num = (s: string) => (s.trim() === '' ? null : Number(s))
const SHOWN: Record<CamFixtureKind, CamFixtureSizeKey[]> = {
  CHUCK: ['outerDiaMm', 'lengthMm', 'boreMm', 'jawHeightMm'], SOFT_JAWS: ['outerDiaMm', 'jawHeightMm', 'lengthMm'],
  VICE: ['jawWidthMm', 'openingMm', 'jawHeightMm', 'bodyHeightMm', 'lengthMm'], HOLDER: ['outerDiaMm', 'gaugeLengthMm', 'flangeDiaMm', 'lengthMm'],
  TURRET_HOLDER: ['outerDiaMm', 'flangeDiaMm', 'lengthMm'],
}

export default function CamFixtures() {
  const canEdit = usePermissions().can('cam.use')
  const [dialog, setDialog] = useState<CamFixture | 'new' | null>(null)
  const [measuring, setMeasuring] = useState(false)
  const fixtures = useQuery({ queryKey: ['cam-fixtures'], queryFn: () => camFixtureApi.list({ includeInactive: true }) })

  const cols: ColumnDef<CamFixture>[] = [
    { id: 'name', header: 'Fixture', accessorKey: 'name' },
    { id: 'kind', header: 'Type', accessorFn: r => kindLabel(r.kind) },
    { id: 'od', header: 'Diameter / width (mm)', accessorFn: r => (r.outerDiaMm ? Number(r.outerDiaMm) : r.jawWidthMm ? Number(r.jawWidthMm) : '') },
    { id: 'len', header: 'Length (mm)', accessorFn: r => (r.lengthMm ? Number(r.lengthMm) : '') },
    { id: 'rpm', header: 'Max rpm', accessorFn: r => r.maxRpm ?? '' },
    { id: 'src', header: 'Numbers from', accessorFn: r => (r.referenceId ? `Maker's catalog list${r.confidence ? ` (${CONFIDENCE[r.confidence] ?? r.confidence})` : ''}` : r.source === 'edited' ? 'Edited by you' : r.source === 'measured' ? 'Measured by you' : 'Typed by you') },
    { id: 'active', header: 'Status', accessorFn: r => (r.isActive ? 'In use' : 'Switched off') },
  ]
  return (
    <div>
      <PageHeader title="CAM fixtures" description="Your chucks, jaws, vices and tool holders. The simulator uses their sizes to check that the tool and the part stay clear of them."
        actions={canEdit ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="outline" onClick={() => setMeasuring(true)}><Ruler className="mr-2 h-4 w-4" />Enter measured sizes</Button>
            <Button onClick={() => setDialog('new')}><Plus className="mr-2 h-4 w-4" />Add fixture</Button>
          </div>
        ) : undefined} />
      <DataTable columns={cols} data={fixtures.data ?? []} isLoading={fixtures.isLoading} error={fixtures.error ? apiMessage(fixtures.error) : undefined}
        onRetry={() => { void fixtures.refetch() }} searchable searchPlaceholder="Search by name..." onRowClick={canEdit ? r => setDialog(r) : undefined}
        emptyMessage="No fixtures yet. Press Add fixture and pick your chuck or vice from the reference list." />
      {measuring && <MeasuredSizes onClose={() => setMeasuring(false)} />}
      {dialog && <FixtureDialog fixture={dialog === 'new' ? null : dialog} onClose={() => setDialog(null)} />}
    </div>
  )
}

function FixtureDialog({ fixture, onClose }: { fixture: CamFixture | null; onClose: () => void }) {
  const qc = useQueryClient()
  const reference = useQuery({ queryKey: ['cam-reference'], queryFn: camFixtureApi.reference, enabled: !fixture, staleTime: 3_600_000 })
  const [refId, setRefId] = useState('')
  const [f, setF] = useState(() => ({
    name: fixture?.name ?? '', kind: (fixture?.kind ?? 'VICE') as CamFixtureKind, maker: fixture?.maker ?? '', rpm: txt(fixture?.maxRpm), notes: fixture?.notes ?? '',
    isActive: fixture?.isActive ?? true,
    sizes: Object.fromEntries(CAM_FIXTURE_SIZE_KEYS.map(k => [k, txt(fixture?.[k])])) as Record<CamFixtureSizeKey, string>,
  }))
  const set = (p: Partial<typeof f>) => setF(s => ({ ...s, ...p }))
  const preset = useMemo(() => reference.data?.fixtures.find(p => p.id === refId), [reference.data, refId])

  const save = useMutation({
    mutationFn: () => {
      if (!fixture && preset) return camFixtureApi.createFromReference(preset.id, f.name.trim() || undefined)
      const body = { name: f.name.trim(), kind: f.kind, maker: f.maker, maxRpm: num(f.rpm), notes: f.notes, isActive: f.isActive,
        ...Object.fromEntries(CAM_FIXTURE_SIZE_KEYS.map(k => [k, num(f.sizes[k])])) }
      return fixture ? camFixtureApi.update(fixture.id, body) : camFixtureApi.create(body)
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cam-fixtures'] }); toast({ title: fixture ? 'Fixture saved' : 'Fixture added' }); onClose() },
    onError: e => toast({ title: 'Could not save the fixture', description: apiMessage(e), variant: 'destructive' }),
  })
  const typedOk = f.name.trim() !== ''
  const canSave = !save.isPending && (fixture ? typedOk : preset ? true : typedOk)

  return (
    <Modal open onOpenChange={o => { if (!o && !save.isPending) onClose() }} size="lg" title={fixture ? fixture.name : 'Add a fixture'}
      description="Sizes are in mm. Leave a box empty when you do not know it: the simulator then keeps its own assumption."
      footer={<><Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button><Button onClick={() => save.mutate()} disabled={!canSave}>{save.isPending ? 'Saving...' : 'Save'}</Button></>}>
      <div className="space-y-3">
        {!fixture && (
          <FormField label="Start from the reference list" hint="Published sizes with their source. Or leave it and type your own below.">
            <ReferencePicker data={reference.data} loading={reference.isLoading} error={reference.error ? apiMessage(reference.error) : undefined} value={refId} onChange={setRefId} />
          </FormField>
        )}
        {preset && <PresetInfo preset={preset} sources={reference.data?.sources ?? []} />}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField label="Name" required={!preset} hint={preset ? 'Empty: the reference name is used' : undefined}><Input value={f.name} maxLength={150} onChange={e => set({ name: e.target.value })} /></FormField>
          {!preset && <FormField label="Type"><select className={SELECT} value={f.kind} onChange={e => set({ kind: e.target.value as CamFixtureKind })}>{CAM_FIXTURE_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></FormField>}
        </div>
        {!preset && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
            {SHOWN[f.kind].map(k => (
              <FormField key={k} label={CAM_FIXTURE_SIZE_LABEL[k]}><Input inputMode="decimal" value={f.sizes[k]} onChange={e => set({ sizes: { ...f.sizes, [k]: e.target.value } })} /></FormField>
            ))}
            {(f.kind === 'CHUCK' || f.kind === 'HOLDER') && <FormField label="Highest speed (rpm)"><Input inputMode="numeric" value={f.rpm} onChange={e => set({ rpm: e.target.value })} /></FormField>}
            <FormField label="Notes"><Input value={f.notes} maxLength={2000} onChange={e => set({ notes: e.target.value })} /></FormField>
          </div>
        )}
        {fixture && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={e => set({ isActive: e.target.checked })} />In use. Untick to hide it from the lists (nothing is deleted).</label>}
      </div>
    </Modal>
  )
}

function ReferencePicker({ data, loading, error, value, onChange }: { data?: CamReference; loading: boolean; error?: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <select className={SELECT} value={value} onChange={e => onChange(e.target.value)} aria-label="Reference entry">
        <option value="">{loading ? 'Loading...' : 'I will type my own sizes'}</option>
        {CAM_FIXTURE_KINDS.map(([k, l]) => (
          <optgroup key={k} label={l}>
            {data?.fixtures.filter(p => p.kind === k).map(p => <option key={p.id} value={p.id}>{p.maker} {p.model}</option>)}
          </optgroup>
        ))}
      </select>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  )
}

function PresetInfo({ preset, sources }: { preset: CamReferencePreset; sources: CamReference['sources'] }) {
  const src = sources.find(s => s.id === preset.source)
  const sizes = CAM_FIXTURE_SIZE_KEYS.filter(k => preset[k] !== null)
  return (
    <div className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm">
      <p className="font-medium">{CONFIDENCE[preset.confidence]}: {preset.maker} {preset.model}</p>
      <p>{sizes.length ? sizes.map(k => `${CAM_FIXTURE_SIZE_LABEL[k].replace(/ \(mm\)/, '')} ${preset[k]} mm`).join(', ') : 'No sizes published.'}{preset.maxRpm ? `, up to ${preset.maxRpm} rpm` : ''}</p>
      {(preset.taperLengthMm || preset.threadNote) && <p className="break-words text-muted-foreground">{preset.taperLengthMm ? `Taper length ${preset.taperLengthMm} mm. ` : ''}{preset.threadNote ? `Thread ${preset.threadNote}.` : ''}</p>}
      {preset.note && <p className="break-words text-muted-foreground">{preset.note}</p>}
      {src && <p className="text-xs text-muted-foreground">Source: {src.maker}, {src.title}. {src.url ? <a className="underline" href={src.url} target="_blank" rel="noreferrer noopener">Open page</a> : 'No public page.'}</p>}
      <p className="text-xs text-muted-foreground">Sizes not published stay empty, and the simulator keeps its own assumption for them. Measure your own fixture when it matters.</p>
    </div>
  )
}
