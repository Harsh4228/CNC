/**
 * One setup of a setup plan: the decisions a programmer makes before writing the program — where the part locates
 * (datums), how it is held (vice / chuck / fixture from the tool room), where it is clamped, where the work zero
 * is and how the setter measures it, and the tools with holder and stick-out. Shown read-only, or as a form while
 * the programmer corrects the AI suggestion.
 */
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { FixtureCombobox } from '@/components/shared/FixtureCombobox'
import { ZERO_METHODS } from '@/lib/ncVerification'

export interface SetupTool {
  toolNo: string
  description: string
  holder: string | null
  stickOutMm: number | null
  notes: string | null
  toolId?: string | null
}

export interface SetupDecisionFields {
  opNo: string
  machineType: string
  clampingMethod: string
  jawSizeMm: number | null
  workOffset: string
  workZeroDescription: string
  stockDimensions: string | null
  locatingSurfaces?: string
  clampPoints?: string
  zeroMeasuringMethod?: string
  fixtureSuggestion?: string | null
  fixtureId?: string | null
  fixtureCode?: string | null
  fixtureName?: string | null
  tools?: SetupTool[]
}

const zeroLabel = (v?: string) => ZERO_METHODS.find(z => z.value === v)?.label ?? v

function Show({ label, value, mono, className }: { label: string; value?: string | null; mono?: boolean; className?: string }) {
  return (
    <div className={className}>
      <span className="font-semibold text-muted-foreground uppercase tracking-wide">{label}</span>
      <p className={mono ? 'font-mono' : undefined}>{value || <span className="text-amber-700">not decided</span>}</p>
    </div>
  )
}

export function SetupDecisions<T extends SetupDecisionFields>({ op, editing, onChange }: {
  op: T
  editing: boolean
  onChange: (patch: Partial<SetupDecisionFields>) => void
}) {
  const tools = op.tools ?? []
  const setTool = (i: number, patch: Partial<SetupTool>) => onChange({ tools: tools.map((t, j) => (j === i ? { ...t, ...patch } : t)) })
  const text = (v: string, max: number) => v.slice(0, max)
  const fixtureText = op.fixtureCode ? `${op.fixtureCode} — ${op.fixtureName ?? ''}` : op.fixtureSuggestion ? `${op.fixtureSuggestion} (suggested, not in the tool room list)` : null

  if (!editing) {
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
          <Show label="Op" value={op.opNo} mono />
          <Show label="Machine" value={op.machineType} />
          <Show label="Stock" value={op.stockDimensions} />
          <Show label="Located on (datums)" value={op.locatingSurfaces} className="sm:col-span-3" />
          <Show label="Workholding" value={`${op.clampingMethod}${op.jawSizeMm != null ? ` (jaws ${op.jawSizeMm} mm)` : ''}`} />
          <Show label="Fixture" value={fixtureText} className="sm:col-span-2" />
          <Show label="Clamp points" value={op.clampPoints} className="sm:col-span-3" />
          <Show label="Work offset" value={op.workOffset} mono />
          <Show label="Zero measured with" value={zeroLabel(op.zeroMeasuringMethod)} />
          <Show label="Work zero" value={op.workZeroDescription} />
        </div>
        {tools.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b bg-muted/50 text-left">
                  <th className="px-2 py-1.5">T#</th><th className="px-2 py-1.5">Tool</th><th className="px-2 py-1.5">Holder</th>
                  <th className="px-2 py-1.5 text-right">Stick-out (mm)</th><th className="px-2 py-1.5">Note</th>
                </tr>
              </thead>
              <tbody>
                {tools.map((t, i) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="px-2 py-1.5 font-mono">{t.toolNo}</td>
                    <td className="px-2 py-1.5">{t.description}</td>
                    <td className="px-2 py-1.5 text-muted-foreground">{t.holder ?? '—'}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{t.stickOutMm ?? <span className="text-amber-700">?</span>}</td>
                    <td className="px-2 py-1.5 text-muted-foreground">{t.notes ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <FormField label="Located on (datums)" hint="Surfaces the part sits against — drawing datums, faces machined in the previous op" className="sm:col-span-2 lg:col-span-3">
          <Textarea rows={2} value={op.locatingSurfaces ?? ''} onChange={e => onChange({ locatingSurfaces: text(e.target.value, 500) })} />
        </FormField>
        <FormField label="Workholding" hint="Vice, 3-jaw chuck (soft jaws), collet, fixture…">
          <Input value={op.clampingMethod} onChange={e => onChange({ clampingMethod: text(e.target.value, 200) })} />
        </FormField>
        <FormField label="Jaw size (mm)">
          <Input type="number" min={0} value={op.jawSizeMm ?? ''} onChange={e => onChange({ jawSizeMm: e.target.value === '' ? null : Number(e.target.value) })} />
        </FormField>
        <FormField label="Fixture (tool room)" hint={op.fixtureSuggestion && !op.fixtureId ? `AI suggested: ${op.fixtureSuggestion}` : 'Leave empty for standard workholding'}>
          <FixtureCombobox
            value={op.fixtureId ?? ''}
            selectedName={op.fixtureCode ? `${op.fixtureCode} — ${op.fixtureName ?? ''}` : undefined}
            onChange={(id, row) => onChange({ fixtureId: id || null, fixtureCode: row?.code ?? null, fixtureName: row?.name ?? null })}
          />
        </FormField>
        <FormField label="Clamp points" hint="Where and how it is clamped — solid sections, clear of the toolpaths" className="sm:col-span-2 lg:col-span-3">
          <Textarea rows={2} value={op.clampPoints ?? ''} onChange={e => onChange({ clampPoints: text(e.target.value, 1000) })} />
        </FormField>
        <FormField label="Work offset">
          <Input value={op.workOffset} onChange={e => onChange({ workOffset: text(e.target.value, 20) })} className="font-mono" />
        </FormField>
        <FormField label="Zero measured with">
          <select
            value={op.zeroMeasuringMethod ?? ''}
            onChange={e => onChange({ zeroMeasuringMethod: e.target.value || undefined })}
            className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          >
            <option value="">Choose…</option>
            {ZERO_METHODS.map(z => <option key={z.value} value={z.value}>{z.label}</option>)}
          </select>
        </FormField>
        <FormField label="Work zero" hint="The point the setter measures (e.g. top face, centre of Ø40 bore)">
          <Input value={op.workZeroDescription} onChange={e => onChange({ workZeroDescription: text(e.target.value, 300) })} />
        </FormField>
        <FormField label="Stock">
          <Input value={op.stockDimensions ?? ''} onChange={e => onChange({ stockDimensions: text(e.target.value, 100) || null })} />
        </FormField>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tools — holder and stick-out</p>
        {tools.map((t, i) => (
          <div key={i} className="grid grid-cols-2 gap-2 rounded-md border p-2 sm:grid-cols-[5rem_1fr_1fr_7rem_1fr_auto]">
            <Input aria-label="Tool number" placeholder="T01" value={t.toolNo} onChange={e => setTool(i, { toolNo: text(e.target.value, 20) })} className="font-mono" />
            <Input aria-label="Tool" placeholder="Tool" value={t.description} onChange={e => setTool(i, { description: text(e.target.value, 300) })} />
            <Input aria-label="Holder" placeholder="Holder" value={t.holder ?? ''} onChange={e => setTool(i, { holder: text(e.target.value, 200) || null })} />
            <Input aria-label="Stick-out in mm" type="number" min={0} placeholder="Stick-out mm" value={t.stickOutMm ?? ''}
              onChange={e => setTool(i, { stickOutMm: e.target.value === '' ? null : Number(e.target.value) })} />
            <Input aria-label="Note" placeholder="Note" value={t.notes ?? ''} onChange={e => setTool(i, { notes: text(e.target.value, 500) || null })} />
            <Button type="button" variant="ghost" size="sm" aria-label={`Remove tool ${t.toolNo}`} onClick={() => onChange({ tools: tools.filter((_, j) => j !== i) })}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm"
          onClick={() => onChange({ tools: [...tools, { toolNo: `T${String(tools.length + 1).padStart(2, '0')}`, description: '', holder: null, stickOutMm: null, notes: null, toolId: null }] })}>
          <Plus className="mr-1 h-3.5 w-3.5" />Add tool
        </Button>
      </div>
    </div>
  )
}
