// Employee profile → Salary: this person's pay — paid per month or per day, the wage, overtime rate, PF and ESI.
// The same settings as HR → Salary → Pay settings (one row there); salary runs use them. Pay is private (hr.pii):
// without that permission the server refuses and the card says so.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Wallet } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/shared/FormField'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { toast } from '@/components/ui/use-toast'
import { hrApi } from '@/lib/api'
import { errorText } from '@/lib/errors'

interface PayRow { employeeId: string; wageType: 'MONTHLY' | 'DAILY' | null; wageAmount: string | null; otRatePerHour: string | null; pfApplicable: boolean | null; esiApplicable: boolean | null }
interface Draft { wageType: 'MONTHLY' | 'DAILY'; wageAmount: string; otRatePerHour: string; pfApplicable: boolean; esiApplicable: boolean }

const toDraft = (r?: PayRow): Draft => ({
  wageType: r?.wageType ?? 'MONTHLY', wageAmount: r?.wageAmount ? String(Number(r.wageAmount)) : '',
  otRatePerHour: r?.otRatePerHour ? String(Number(r.otRatePerHour)) : '', pfApplicable: r?.pfApplicable ?? false, esiApplicable: r?.esiApplicable ?? false,
})

export function EmployeePayCard({ employeeId, editable }: { employeeId: string; editable: boolean }) {
  const qc = useQueryClient()
  const { data, isLoading, error } = useQuery<PayRow[]>({ queryKey: ['pay-settings'], queryFn: () => hrApi.getPaySettings() })
  const row = data?.find((r) => r.employeeId === employeeId)
  const [draft, setDraft] = useState<Draft>(toDraft())
  useEffect(() => { setDraft(toDraft(row)) }, [row])
  const changed = JSON.stringify(draft) !== JSON.stringify(toDraft(row))
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))

  const save = useMutation({
    mutationFn: () => {
      if (!(Number(draft.wageAmount) > 0)) throw new Error('Enter the wage')
      return hrApi.savePay(employeeId, { ...draft, wageAmount: Number(draft.wageAmount), otRatePerHour: draft.otRatePerHour ? Number(draft.otRatePerHour) : null })
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['pay-settings'] }); toast({ title: 'Pay saved', description: 'Used when the month is calculated. Press Recalculate on Salary for a month already calculated.' }) },
    onError: (e) => toast({ title: 'Not saved', description: errorText(e), variant: 'destructive' }),
  })

  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><Wallet className="h-4 w-4" />Salary</CardTitle></CardHeader>
      <CardContent>
        {isLoading ? <MachineLoader label="Loading pay…" size="sm" />
          : error ? <p role="alert" className="text-sm text-destructive">{errorText(error) ?? 'Could not load the pay.'}</p>
          : (
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
              {!row?.wageType && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">No pay set yet — the salary calculation leaves this person out until it is.</p>}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <FormField label="Paid">
                  <Select value={draft.wageType} disabled={!editable} onValueChange={(v) => set({ wageType: v as Draft['wageType'] })}>
                    <SelectTrigger aria-label="Paid per"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="MONTHLY">Per month</SelectItem><SelectItem value="DAILY">Per day</SelectItem></SelectContent>
                  </Select>
                </FormField>
                <FormField label={draft.wageType === 'MONTHLY' ? 'Wage (₹ per month)' : 'Wage (₹ per day)'} required>
                  <Input type="number" min={0} step="1" disabled={!editable} value={draft.wageAmount} onChange={(e) => set({ wageAmount: e.target.value })} />
                </FormField>
                <FormField label="Overtime pay (₹ per hour)" hint="Your rate for each overtime hour; change it any time. Empty: the plain hourly rate, not doubled">
                  <Input type="number" min={0} step="0.5" disabled={!editable} value={draft.otRatePerHour} placeholder="Your rate" onChange={(e) => set({ otRatePerHour: e.target.value })} />
                </FormField>
                <div className="flex items-end gap-6 pb-2">
                  <label className="flex items-center gap-2 text-sm"><Checkbox checked={draft.pfApplicable} disabled={!editable} onCheckedChange={(v) => set({ pfApplicable: v === true })} />PF</label>
                  <label className="flex items-center gap-2 text-sm"><Checkbox checked={draft.esiApplicable} disabled={!editable} onCheckedChange={(v) => set({ esiApplicable: v === true })} />ESI</label>
                </div>
              </div>
              {editable && (
                <div className="flex justify-end gap-2">
                  {changed && <Button type="button" variant="outline" onClick={() => setDraft(toDraft(row))}>Undo</Button>}
                  <Button type="submit" disabled={!changed || save.isPending}>{save.isPending ? 'Saving…' : 'Save pay'}</Button>
                </div>
              )}
            </form>
          )}
      </CardContent>
    </Card>
  )
}
