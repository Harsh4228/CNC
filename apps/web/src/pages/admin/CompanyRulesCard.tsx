// Admin → Settings → Company rules: this company's document numbering, salary, attendance and invoicing rules.
// Anything not changed here follows the platform default (set by SpindleIQ) — "Back to defaults" returns to it.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { SlidersHorizontal } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { toast } from '@/components/ui/use-toast'
import { adminApi } from '@/lib/api'
import { serverMessage } from '@/lib/gstNotes'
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
}
type GroupKey = 'numbering' | 'salary' | 'attendance' | 'invoicing'

export function CompanyRulesCard() {
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery<RulesView>({ queryKey: ['company-rules'], queryFn: () => adminApi.getCompanyRules() })
  const save = useMutation({
    mutationFn: ({ group, value }: { group: GroupKey; value: unknown }) => adminApi.saveCompanyRules(group, value),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['company-rules'] }); toast({ title: 'Rules saved', description: 'They apply from now on.' }) },
    onError: (e) => toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }),
  })
  const reset = useMutation({
    mutationFn: (group: GroupKey) => adminApi.resetCompanyRules(group),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['company-rules'] }); toast({ title: 'Back to the defaults' }) },
    onError: (e) => toast({ title: 'Not reset', description: serverMessage(e), variant: 'destructive' }),
  })
  const resetFor = (g: GroupKey, changed: boolean) => (changed ? () => reset.mutate(g) : undefined)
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
            </TabsList>
            <TabsContent value="numbering" className="mt-4">
              <NumberingEditor rows={data.numbering} saving={saving} onSave={(value) => save.mutate({ group: 'numbering', value })}
                onReset={resetFor('numbering', data.numbering.some(r => r.changed))} />
            </TabsContent>
            <TabsContent value="salary" className="mt-4">
              <SalaryRulesEditor value={data.salary.inForce} saving={saving} onSave={(value) => save.mutate({ group: 'salary', value })} onReset={resetFor('salary', data.salary.changed)} />
            </TabsContent>
            <TabsContent value="attendance" className="mt-4">
              <AttendanceRulesEditor value={data.attendance.inForce} saving={saving} onSave={(value) => save.mutate({ group: 'attendance', value })} onReset={resetFor('attendance', data.attendance.changed)} />
            </TabsContent>
            <TabsContent value="invoicing" className="mt-4">
              <InvoicingEditor value={data.invoicing.inForce} saving={saving} onSave={(value) => save.mutate({ group: 'invoicing', value })} onReset={resetFor('invoicing', data.invoicing.changed)} />
            </TabsContent>
          </Tabs>
        )}
      </CardContent>
    </Card>
  )
}
