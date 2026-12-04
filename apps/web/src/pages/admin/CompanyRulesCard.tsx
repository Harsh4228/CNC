// Admin → Settings → Company rules: this company's document numbering, salary, attendance and invoicing rules.
// Anything not changed here follows the platform default (set by SpindleIQ) — "Back to defaults" returns to it.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { SlidersHorizontal } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { adminApi } from '@/lib/api'
import { serverMessage } from '@/lib/gstNotes'
import { EditCounter } from './CountersCard'
import {
  NumberingEditor, SalaryRulesEditor, AttendanceRulesEditor, InvoicingEditor,
  type NumberingRow, type SalaryRules, type AttendanceRules, type InvoicingRules,
} from '@/components/settings/RuleEditors'

interface Group<T> { inForce: T; defaults: T; changed: boolean }
interface RulesView {
  numbering: NumberingRow[]
  salary: Group<SalaryRules>
  attendance: Group<AttendanceRules>
  invoicing: Group<InvoicingRules>
  docPrefix: Group<{ companyPrefix: string }>
  purchase?: Group<{ overReceiptTolerancePct: number }>
}
type GroupKey = 'numbering' | 'salary' | 'attendance' | 'invoicing' | 'docPrefix' | 'purchase'

/** Purchase: how much more than a PO line still waits for may be received without approval */
function PurchaseRulesEditor({ value, saving, onSave, onReset }: { value: number; saving: boolean; onSave: (v: number) => void; onReset?: () => void }) {
  const [v, setV] = useState(String(value))
  useEffect(() => { setV(String(value)) }, [value])
  const n = Number(v)
  const bad = v === '' || !Number.isFinite(n) || n < 0 || n > 50
  return (
    <div className="space-y-3">
      <FormField label="Extra quantity allowed without approval (% of the ordered quantity)" error={bad ? '0 to 50' : undefined}
        hint="A vendor sending more than is pending on a PO line: up to this % is accepted; more needs someone who approves purchases. 0 = nothing extra without approval. Bar / kg material often comes 2–5 % over." className="max-w-md">
        <Input type="number" min={0} max={50} step="0.5" value={v} onChange={(e) => setV(e.target.value)} aria-label="Extra quantity allowed %" />
      </FormField>
      <div className="flex gap-2">
        <Button type="button" disabled={saving || bad || n === value} onClick={() => onSave(n)}>Save</Button>
        {onReset && <Button type="button" variant="outline" disabled={saving} onClick={onReset}>Back to defaults</Button>}
      </div>
    </div>
  )
}
/** API path of a group's save (the company prefix is /company-rules/doc-prefix) */
const savePath = (g: GroupKey) => (g === 'docPrefix' ? 'doc-prefix' : g)

/** The company's short code in front of every document number: GO → GO-PO-26-00042 */
function CompanyPrefixField({ value, po, saving, onSave }: { value: string; po: NumberingRow | undefined; saving: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  useEffect(() => { setV(value) }, [value])
  const clean = v.trim().toUpperCase()
  const bad = !/^[A-Z0-9]*$/.test(clean)
  // A purchase order number with the prefix being typed (its own format: prefix, year, separator, padding)
  const preview = po ? (() => {
    const f = po.format
    const d = new Date()
    const fyStart = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1
    const year = f.year === 'NONE' ? '' : f.year === 'YY' ? String(d.getFullYear()).slice(-2) : f.year === 'YYYY' ? String(d.getFullYear())
      : `${String(fyStart).slice(-2)}-${String(fyStart + 1).slice(-2)}`
    return [clean, f.prefix, year, '42'.padStart(f.padLength, '0')].filter(Boolean).join(f.separator)
  })() : null
  return (
    <div className="mb-4 flex flex-wrap items-end gap-3 rounded-lg border bg-muted/30 p-3">
      <FormField label="Company prefix" hint="Goes in front of every document number from now on. Numbers already made keep theirs. Blank = none."
        error={bad ? 'Letters and digits only' : undefined} className="w-56">
        <Input aria-label="Company prefix" value={v} maxLength={10} placeholder="e.g. GO" onChange={(e) => setV(e.target.value)} />
      </FormField>
      {preview && <p className="pb-2 text-sm text-muted-foreground">Purchase order: <span className="font-mono font-medium text-foreground">{preview}</span></p>}
      <Button type="button" className="mb-0.5" disabled={saving || bad || clean === value} onClick={() => onSave(clean)}>Save prefix</Button>
    </div>
  )
}

export function CompanyRulesCard() {
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery<RulesView>({ queryKey: ['company-rules'], queryFn: () => adminApi.getCompanyRules() })
  const save = useMutation({
    mutationFn: ({ group, value }: { group: GroupKey; value: unknown }) => adminApi.saveCompanyRules(savePath(group), value),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['company-rules'] }); toast({ title: 'Rules saved', description: 'They apply from now on.' }) },
    onError: (e) => toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }),
  })
  const reset = useMutation({
    mutationFn: (group: GroupKey) => adminApi.resetCompanyRules(group),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['company-rules'] }); toast({ title: 'Back to the defaults' }) },
    onError: (e) => toast({ title: 'Not reset', description: serverMessage(e), variant: 'destructive' }),
  })
  const resetFor = (g: GroupKey, changed: boolean) => (changed ? () => reset.mutate(g) : undefined)
  // A document's counter being set (Counter column of Document numbers)
  const [counterOf, setCounterOf] = useState<NumberingRow | null>(null)
  const saving = save.isPending || reset.isPending
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><SlidersHorizontal className="h-4 w-4" />Company rules</CardTitle>
        <CardDescription>How this company numbers documents, pays salaries, counts attendance and invoices. Unchanged rules follow SpindleIQ's defaults.</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading && <MachineLoader label="Loading rules…" size="sm" />}
        {error && <p role="alert" className="text-sm text-destructive">Could not load the rules. <Button variant="link" className="h-auto p-0" onClick={() => { void refetch() }}>Try again</Button></p>}
        {data && (
          <Tabs defaultValue="numbering">
            <TabsList>
              <TabsTrigger value="numbering">Document numbers</TabsTrigger>
              <TabsTrigger value="salary">Salary</TabsTrigger>
              <TabsTrigger value="attendance">Attendance</TabsTrigger>
              <TabsTrigger value="invoicing">Invoicing</TabsTrigger>
              {data.purchase && <TabsTrigger value="purchase">Purchase</TabsTrigger>}
            </TabsList>
            <TabsContent value="numbering" className="mt-4">
              <CompanyPrefixField value={data.docPrefix?.inForce.companyPrefix ?? ''} saving={saving}
                po={data.numbering.find((n) => n.doc === 'PURCHASE_ORDER')}
                onSave={(companyPrefix) => save.mutate({ group: 'docPrefix', value: { companyPrefix } })} />
              <NumberingEditor rows={data.numbering} saving={saving} onSave={(value) => save.mutate({ group: 'numbering', value })}
                companyPrefix={data.docPrefix?.inForce.companyPrefix ?? ''} onEditCounter={setCounterOf}
                onReset={resetFor('numbering', data.numbering.some(r => r.changed))} />
            </TabsContent>
            <TabsContent value="salary" className="mt-4">
              <SalaryRulesEditor value={data.salary.inForce} saving={saving} onSave={(value) => save.mutate({ group: 'salary', value })} onReset={resetFor('salary', data.salary.changed)} />
            </TabsContent>
            <TabsContent value="attendance" className="mt-4">
              <AttendanceRulesEditor value={data.attendance.inForce} saving={saving} onSave={(value) => save.mutate({ group: 'attendance', value })} onReset={resetFor('attendance', data.attendance.changed)} />
            </TabsContent>
            {data.purchase && (
              <TabsContent value="purchase" className="mt-4">
                <PurchaseRulesEditor value={data.purchase.inForce.overReceiptTolerancePct} saving={saving}
                  onSave={(overReceiptTolerancePct) => save.mutate({ group: 'purchase', value: { overReceiptTolerancePct } })} onReset={resetFor('purchase', data.purchase.changed)} />
              </TabsContent>
            )}
            <TabsContent value="invoicing" className="mt-4">
              <InvoicingEditor value={data.invoicing.inForce} saving={saving} onSave={(value) => save.mutate({ group: 'invoicing', value })} onReset={resetFor('invoicing', data.invoicing.changed)} />
            </TabsContent>
          </Tabs>
        )}
        {counterOf?.counter && (
          <EditCounter c={{ key: counterOf.counter.key, label: counterOf.label, lastNumber: counterOf.counter.lastNumber, last: counterOf.counter.last, next: counterOf.counter.next }}
            onClose={() => setCounterOf(null)} />
        )}
      </CardContent>
    </Card>
  )
}
