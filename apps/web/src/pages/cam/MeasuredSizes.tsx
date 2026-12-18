/**
 * "Measured sizes": the easy way to put the shop's real chuck, soft-jaw, vice and holder numbers into the fixture library.
 * Each field says where to measure and what the simulator does with the number (fixturePresets.ts is the truth for that).
 * A fixture saved here is marked "measured" and is used by the simulator exactly like any other fixture of the library.
 */
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { FormField } from '@/components/shared/FormField'
import { InfoHint } from '@/components/shared/InfoHint'
import { Modal } from '@/components/shared/Modal'
import { camFixtureApi, type CamFixtureBody, type CamFixtureKind, type CamReferencePreset } from '@/lib/api'
import { MEASURE_GUIDE } from './measureGuide'
import { apiMessage } from '@/lib/errors'

const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')))

export function MeasuredSizes({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const [kind, setKind] = useState<CamFixtureKind>('CHUCK')
  const [name, setName] = useState('')
  const [maker, setMaker] = useState('')
  const [vals, setVals] = useState<Record<string, string>>({})
  const [catalogId, setCatalogId] = useState('')
  const reference = useQuery({ queryKey: ['cam-reference'], queryFn: camFixtureApi.reference, staleTime: 3_600_000 })
  const catalog = useMemo(() => (reference.data?.fixtures ?? []).filter(p => p.kind === kind), [reference.data, kind])
  const preset = catalog.find(p => p.id === catalogId)
  const guide = MEASURE_GUIDE.find(g => g.kind === kind) ?? MEASURE_GUIDE[0]
  const entered = guide.fields.filter(f => (vals[`${kind}.${f.key}`] ?? '').trim() !== '')
  const bad = entered.find(f => { const v = num(vals[`${kind}.${f.key}`]); return v === null || !Number.isFinite(v) || v <= 0 })
  // Catalog numbers put into the boxes: if you change none of them, the fixture is saved as "from the maker's catalog", not as measured
  const changed = !preset || guide.fields.some(f => (vals[`${kind}.${f.key}`] ?? '').trim() !== String((preset as unknown as Record<string, unknown>)[f.key] ?? ''))
  const pickCatalog = (id: string) => {
    setCatalogId(id)
    const p = catalog.find(x => x.id === id)
    const next: Record<string, string> = {}
    for (const f of guide.fields) { const v = p ? (p as unknown as Record<string, number | null>)[f.key] : null; if (v !== null && v !== undefined) next[`${kind}.${f.key}`] = String(v) }
    setVals(v => ({ ...Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith(`${kind}.`))), ...next }))
    if (p) { setName(`${p.maker} ${p.model}`.slice(0, 150)); setMaker(p.maker) }
  }
  const problem = !name.trim() ? 'Give it a name.' : entered.length === 0 ? 'Type at least one measured number.' : bad ? `${bad.label}: type a number above 0.` : null

  const save = useMutation({
    mutationFn: () => {
      if (preset && !changed) return camFixtureApi.createFromReference(preset.id, name.trim())
      const body: CamFixtureBody & { name: string; kind: CamFixtureKind } = { name: name.trim(), kind, maker: maker.trim(), measured: true, notes: preset ? `Started from the maker's catalog (${preset.maker} ${preset.model}); numbers changed by us.` : 'Measured by us.' }
      if (preset?.taper) body.taper = preset.taper
      for (const f of entered) body[f.key] = num(vals[`${kind}.${f.key}`])
      return camFixtureApi.create(body)
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cam-fixtures'] }); toast({ title: preset && !changed ? 'Saved as maker\'s catalog sizes' : 'Measured sizes saved' }); onClose() },
    onError: e => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <Modal open onOpenChange={o => { if (!o && !save.isPending) onClose() }} size="xl" title="Enter measured sizes"
      description="Measure your own chuck, jaws, vice and holders and type the numbers here. They are saved in the fixture library, marked as measured by you."
      footer={<><Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button><Button onClick={() => save.mutate()} disabled={save.isPending || !!problem} title={problem ?? undefined}>{save.isPending ? 'Saving...' : 'Save sizes'}</Button></>}>
      <div className="min-w-0 space-y-4">
        <div className="rounded-md border bg-muted/40 p-3 text-sm">
          <p className="font-medium">Before you start</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
            <li>Use calipers or a height gauge, and write millimetres. Measure twice.</li>
            <li>Leave a box empty when you did not measure it. The simulator then keeps its own assumption, and says so.</li>
            <li>One saved row is one fixture. Measure a second chuck or vice? Save it again under another name.</li>
          </ul>
        </div>
        <Tabs value={kind} onValueChange={v => { setKind(v as CamFixtureKind); setCatalogId('') }}>
          <TabsList className="mb-3 h-auto flex-wrap">{MEASURE_GUIDE.map(g => <TabsTrigger key={g.kind} value={g.kind}>{g.tab}</TabsTrigger>)}</TabsList>
          {MEASURE_GUIDE.map(g => (
            <TabsContent key={g.kind} value={g.kind} className="space-y-3">
              <p className="text-sm text-muted-foreground">{g.intro}</p>
              {g.kind === kind && catalog.length > 0 && (
                <FormField label="Start from the maker's catalog" hint="Optional. Fills the boxes with published numbers. Change every number you measured yourself.">
                  <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" aria-label="Maker's catalog entry" value={catalogId} onChange={e => pickCatalog(e.target.value)}>
                    <option value="">No, I will type my own numbers</option>
                    {catalog.map(p => <option key={p.id} value={p.id}>{p.maker} {p.model}</option>)}
                  </select>
                </FormField>
              )}
              {g.kind === kind && preset && <CatalogNote preset={preset} changed={changed} />}
              {g.kind === kind && reference.isError && <p role="alert" className="text-xs text-red-700">The maker's catalog list could not be loaded. You can still type your own numbers.</p>}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField label="Name" required hint="Make and model, or where it stands (Lathe 2 chuck)"><Input value={name} maxLength={150} onChange={e => setName(e.target.value)} /></FormField>
                <FormField label="Maker"><Input value={maker} maxLength={80} onChange={e => setMaker(e.target.value)} /></FormField>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {g.fields.map(f => (
                  <FormField key={f.key} label={f.label} hint={f.where}
                    labelAside={<InfoHint text={`What the simulator does: ${f.sim}`} />}>
                    <Input inputMode="decimal" value={vals[`${g.kind}.${f.key}`] ?? ''} onChange={e => setVals(v => ({ ...v, [`${g.kind}.${f.key}`]: e.target.value }))} />
                  </FormField>
                ))}
              </div>
              <ul className="space-y-1 border-t pt-3 text-xs text-muted-foreground">
                {g.fields.map(f => <li key={f.key} className="break-words"><span className="font-medium text-foreground">{f.label.replace(/ \(.*\)$/, '')}:</span> {f.sim}</li>)}
              </ul>
            </TabsContent>
          ))}
        </Tabs>
        {problem && <p className="text-xs text-muted-foreground" role="status">{problem}</p>}
      </div>
    </Modal>
  )
}

function CatalogNote({ preset, changed }: { preset: CamReferencePreset; changed: boolean }) {
  const trust = preset.confidence === 'high' ? 'read from the maker\'s own page' : preset.confidence === 'medium' ? 'fairly sure, from a catalog or standard' : 'a typical value: check before use'
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
      <p className="break-words font-medium">{changed ? 'Some numbers changed by you.' : 'These are maker\'s catalog numbers, not measured by you.'} Catalog: {trust}.</p>
      {preset.note && <p className="mt-1 break-words">{preset.note}</p>}
    </div>
  )
}
