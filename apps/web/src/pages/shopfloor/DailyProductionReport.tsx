import { DataTable } from '@/components/shared/DataTable'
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

  const { data, isLoading, isError, refetch, isFetching , error: tableReadError0 } = useQuery({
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
      <div className="grid gap-4 sm:grid-cols-3">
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
              <><DataTable<NonNullable<typeof hourlySlots>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void refetch() }} tableId="pages-shopfloor-daily-production-report-detail-hourlyslots" data={hourlySlots ?? []} columns={[
                  {
                      id: 'slot', header: "Time Slot", accessorFn: (row, index) => row?.slot, meta: { filterType: 'date' }, cell: ({ row: tableRow }) => {
                          const row = tableRow.original;
                          return <div className="border px-3 py-1.5 font-mono">{row.slot}</div>;
                      }
                  },
                  {
                      id: 'goodQty', header: "Good Pcs", accessorFn: (row, index) => row?.goodQty, cell: ({ row: tableRow }) => {
                          const row = tableRow.original;
                          return <div className="border px-3 py-1.5 text-right font-medium text-green-600">{row.goodQty || '-'}</div>;
                      }, meta: { filterType: 'number' }
                  },
                  {
                      id: 'rejectQty', header: "Reject Pcs", accessorFn: (row, index) => row?.rejectQty, cell: ({ row: tableRow }) => {
                          const row = tableRow.original;
                          return <div className="border px-3 py-1.5 text-right font-medium text-red-600">{row.rejectQty || '-'}</div>;
                      }, meta: { filterType: 'number' }
                  },
                  {
                      id: 'column3', header: "Total", accessorFn: (row, index) => { const total = row?.totalQty ?? 0; return total; }, cell: ({ row: tableRow }) => {
                          const row = tableRow.original;
                          const total = row.totalQty ?? 0;
                          return <div className="border px-3 py-1.5 text-right">{total || '-'}</div>;
                      }, meta: { filterType: 'number' }
                  },
                  {
                      id: 'goodQty4', header: "Bar", accessorFn: (row) => row?.goodQty, cell: ({ row: tableRow }) => {
                          const row = tableRow.original;
                          return <div className="border px-3 py-1.5"><div className="flex gap-0.5 items-center">
                                          {row.goodQty > 0 && (<div className="bg-green-400 h-4 rounded-sm" style={{ width: `${(row.goodQty / maxTotal) * 120}px` }}/>)}
                                          {row.rejectQty > 0 && (<div className="bg-red-400 h-4 rounded-sm" style={{ width: `${(row.rejectQty / maxTotal) * 120}px` }}/>)}
                                        </div></div>;
                      }
                  }
              ]} /><div>
                  <div className="flex flex-wrap bg-muted font-bold">
                    <div className="border px-3 py-2">TOTAL</div>
                    <div className="border px-3 py-2 text-right text-green-700">Good: {totals.goodQty}</div>
                    <div className="border px-3 py-2 text-right text-red-700">Rejected: {totals.rejectQty}</div>
                    <div className="border px-3 py-2 text-right">Pieces: {totalPcs}</div>
                    <div className="border px-3 py-2">{rejection}% rejection</div>
                  </div>
                </div></>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
