import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/PageHeader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { MachineCombobox } from '@/components/shared/MachineCombobox'
import { shopfloorApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { LoadError } from '@/components/shopfloor/LoadError'

export default function DailyProductionReport() {
  const today = new Date().toISOString().split('T')[0]
  const [date, setDate] = useState(today)
  const [machineId, setMachineId] = useState('')

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['daily-production-report', date, machineId],
    queryFn: () => shopfloorApi.getDailyProductionReport({ date, ...(machineId && { machineId }) }),
    enabled: !!date,
  })

  // All totals / percentages are computed by the API
  const hourlySlots: { slot: string; goodQty: number; rejectQty: number; totalQty: number }[] = data?.hourlySlots ?? []
  const totals = data?.totals ?? { goodQty: 0, rejectQty: 0, totalQty: 0, rejectionPct: 0 }
  const totalPcs: number = totals.totalQty ?? 0
  const rejection = Number(totals.rejectionPct ?? 0).toFixed(1)
  const maxTotal: number = data?.maxSlotQty ?? 1
  // Failed to load: dashes and a retry, not a false day of 0 pieces
  const failed = isError && !data
  const kpi = (v: React.ReactNode) => (failed ? '—' : v)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Daily Production Report"
        description="Hourly production tracking — Form F-PDN-01"
        breadcrumbs={[{ label: 'Shopfloor' }, { label: 'Daily Production Report' }]}
      />

      {/* Filters */}
      <Card>
        <CardContent className="pt-4">
          <div className="flex flex-wrap gap-4 items-end">
            <div className="space-y-1">
              <Label>Date</Label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
            </div>
            <div className="space-y-1 min-w-[200px]">
              <Label>Machine (optional)</Label>
              <MachineCombobox value={machineId} onChange={setMachineId} placeholder="All machines" />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* KPI Summary */}
      <div className="grid grid-cols-3 gap-4">
        <Card>
          <CardContent className="pt-6">
            <p className="text-muted-foreground text-sm">Good Pieces</p>
            <p className="text-3xl font-bold text-green-600">{kpi(totals.goodQty)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-muted-foreground text-sm">Reject Pieces</p>
            <p className="text-3xl font-bold text-red-600">{kpi(totals.rejectQty)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-muted-foreground text-sm">Rejection Rate</p>
            <p className="text-3xl font-bold text-orange-600">{kpi(`${rejection}%`)}</p>
          </CardContent>
        </Card>
      </div>

      {/* Hourly Table */}
      <Card>
        <CardHeader>
          <CardTitle>Hourly Breakdown — {date}</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <MachineLoader label="Loading production report..." size="sm" />
          ) : failed ? (
            <LoadError what="the report" onRetry={() => refetch()} retrying={isFetching} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-muted">
                    <th className="border px-3 py-2 text-left font-semibold">Time Slot</th>
                    <th className="border px-3 py-2 text-right font-semibold text-green-700">Good Pcs</th>
                    <th className="border px-3 py-2 text-right font-semibold text-red-700">Reject Pcs</th>
                    <th className="border px-3 py-2 text-right font-semibold">Total</th>
                    <th className="border px-3 py-2 text-left font-semibold">Bar</th>
                  </tr>
                </thead>
                <tbody>
                  {hourlySlots.map((row) => {
                    const total = row.totalQty ?? 0
                    return (
                      <tr key={row.slot} className={cn('border-b', total > 0 ? '' : 'text-muted-foreground')}>
                        <td className="border px-3 py-1.5 font-mono">{row.slot}</td>
                        <td className="border px-3 py-1.5 text-right font-medium text-green-600">{row.goodQty || '-'}</td>
                        <td className="border px-3 py-1.5 text-right font-medium text-red-600">{row.rejectQty || '-'}</td>
                        <td className="border px-3 py-1.5 text-right">{total || '-'}</td>
                        <td className="border px-3 py-1.5">
                          <div className="flex gap-0.5 items-center">
                            {row.goodQty > 0 && (
                              <div
                                className="bg-green-400 h-4 rounded-sm"
                                style={{ width: `${(row.goodQty / maxTotal) * 120}px` }}
                              />
                            )}
                            {row.rejectQty > 0 && (
                              <div
                                className="bg-red-400 h-4 rounded-sm"
                                style={{ width: `${(row.rejectQty / maxTotal) * 120}px` }}
                              />
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-muted font-bold">
                    <td className="border px-3 py-2">TOTAL</td>
                    <td className="border px-3 py-2 text-right text-green-700">{totals.goodQty}</td>
                    <td className="border px-3 py-2 text-right text-red-700">{totals.rejectQty}</td>
                    <td className="border px-3 py-2 text-right">{totalPcs}</td>
                    <td className="border px-3 py-2">{rejection}% rejection</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
