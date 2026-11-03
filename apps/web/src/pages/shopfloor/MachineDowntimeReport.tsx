import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/PageHeader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { MachineCombobox } from '@/components/shared/MachineCombobox'
import { shopfloorApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { LoadError } from '@/components/shopfloor/LoadError'

const CATEGORY_LABELS: Record<string, string> = {
  BREAKDOWN: 'Breakdown',
  NO_MATERIAL: 'No Material',
  POWER_CUT: 'Power Cut',
  CHANGEOVER: 'Changeover',
  WAITING_INSPECTION: 'Waiting Insp.',
  NO_OPERATOR: 'No Operator',
  PLANNED_MAINTENANCE: 'Planned Maint.',
  OTHER: 'Other',
  LUNCH_BREAK: 'Lunch Break',
  URGENT_JOB: 'Urgent Job',
  P1_LOT: 'P1 Lot',
  AIR_FAULT: 'Air Fault',
  CUTTING_OIL: 'Cutting Oil',
  NO_LOAD: 'No Load',
  SCRAP_REMOVE: 'Scrap Remove',
}

const CATEGORY_COLORS: Record<string, string> = {
  BREAKDOWN: 'bg-red-100 text-red-800',
  NO_MATERIAL: 'bg-yellow-100 text-yellow-800',
  POWER_CUT: 'bg-orange-100 text-orange-800',
  CHANGEOVER: 'bg-blue-100 text-blue-800',
  WAITING_INSPECTION: 'bg-purple-100 text-purple-800',
  NO_OPERATOR: 'bg-pink-100 text-pink-800',
  PLANNED_MAINTENANCE: 'bg-teal-100 text-teal-800',
  OTHER: 'bg-gray-100 text-gray-700',
}

const CATEGORIES = ['BREAKDOWN', 'NO_MATERIAL', 'POWER_CUT', 'CHANGEOVER', 'WAITING_INSPECTION', 'NO_OPERATOR', 'PLANNED_MAINTENANCE', 'OTHER']

export default function MachineDowntimeReport() {
  const today = new Date().toISOString().split('T')[0]
  const [date, setDate] = useState(today)
  const [machineId, setMachineId] = useState('')

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['downtime-report', date, machineId],
    queryFn: () => shopfloorApi.getDowntimeReport({ date, ...(machineId && { machineId }) }),
    enabled: !!date,
  })
  // Failed to load: say so with a retry, not a false "no downtime" day
  const failed = isError && !data
  const notLoaded = <p className="text-muted-foreground text-sm py-8 text-center">Not loaded — see the error above</p>

  const byCategory: Record<string, number> = data?.byCategory ?? {}
  const hourlyGrid: Array<Record<string, number> & { slot: string; total: number }> = data?.hourlyGrid ?? []
  const totalMin: number = data?.totalDowntimeMin ?? 0
  const totalHrs = Number(data?.totalDowntimeHrs ?? 0).toFixed(1)
  const byCategoryHrs: Record<string, number> = data?.byCategoryHrs ?? {}
  const downtimeRows: any[] = data?.rows ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title="Machine Downtime Report"
        description="Idle time analysis by category and hour — Form F-IDLE"
        breadcrumbs={[{ label: 'Shopfloor' }, { label: 'Downtime Report' }]}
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

      {/* Summary by Category */}
      <Card>
        <CardHeader><CardTitle>Downtime by Category — {date}</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? (
            <MachineLoader label="Loading downtime summary..." size="sm" />
          ) : failed ? (
            <LoadError what="the downtime report" onRetry={() => refetch()} retrying={isFetching} />
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {CATEGORIES.map((cat) => {
                const mins = byCategory[cat] ?? 0
                return (
                  <div key={cat} className={['rounded-lg p-3 text-sm', CATEGORY_COLORS[cat]].join(' ')}>
                    <p className="font-medium">{CATEGORY_LABELS[cat]}</p>
                    <p className="text-xl font-bold mt-1">{mins} min</p>
                    <p className="text-xs opacity-75">{Number(byCategoryHrs[cat] ?? 0).toFixed(1)} hrs</p>
                  </div>
                )
              })}
              <div className="rounded-lg p-3 text-sm bg-gray-800 text-white col-span-2 md:col-span-4">
                <p className="font-medium">Total Downtime</p>
                <p className="text-xl font-bold">{totalMin} min ({totalHrs} hrs)</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Hourly Grid */}
      <Card>
        <CardHeader><CardTitle>Hourly Breakdown (minutes per slot)</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? (
            <MachineLoader label="Loading downtime report..." size="sm" />
          ) : failed ? (
            notLoaded
          ) : (
            <div className="overflow-x-auto">
              <table className="text-xs border-collapse min-w-max">
                <thead>
                  <tr className="bg-muted">
                    <th className="border px-2 py-1.5 text-left font-semibold sticky left-0 bg-muted">Time</th>
                    {CATEGORIES.map((cat) => (
                      <th key={cat} className="border px-2 py-1.5 text-center font-semibold whitespace-nowrap">
                        {CATEGORY_LABELS[cat]}
                      </th>
                    ))}
                    <th className="border px-2 py-1.5 text-center font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {hourlyGrid.map((row) => {
                    const rowTotal = row.total ?? 0
                    return (
                      <tr key={row.slot} className="border-b hover:bg-muted/50">
                        <td className="border px-2 py-1 font-mono sticky left-0 bg-background">{row.slot}</td>
                        {CATEGORIES.map((cat) => {
                          const val = row[cat] ?? 0
                          return (
                            <td key={cat} className={['border px-2 py-1 text-center', val > 0 ? 'font-medium text-red-700 bg-red-50' : 'text-muted-foreground'].join(' ')}>
                              {val > 0 ? val : '-'}
                            </td>
                          )
                        })}
                        <td className={['border px-2 py-1 text-center font-medium', rowTotal > 0 ? '' : 'text-muted-foreground'].join(' ')}>
                          {rowTotal > 0 ? rowTotal : '-'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-muted font-bold">
                    <td className="border px-2 py-1.5 sticky left-0 bg-muted">TOTAL</td>
                    {CATEGORIES.map((cat) => (
                      <td key={cat} className="border px-2 py-1.5 text-center">{byCategory[cat] ?? 0}</td>
                    ))}
                    <td className="border px-2 py-1.5 text-center">{totalMin}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Raw Log */}
      <Card>
        <CardHeader><CardTitle>Downtime Events Log</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? (
            <MachineLoader label="Loading downtime..." size="sm" />
          ) : failed ? (
            notLoaded
          ) : downtimeRows.length === 0 ? (
            <p className="text-muted-foreground text-sm py-8 text-center">No downtime recorded for this date</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="py-2 text-left">Machine</th>
                  <th className="py-2 text-left">Start</th>
                  <th className="py-2 text-left">End</th>
                  <th className="py-2 text-right">Duration (min)</th>
                  <th className="py-2 text-left">Category</th>
                  <th className="py-2 text-left">Remarks</th>
                </tr>
              </thead>
              <tbody>
                {downtimeRows.map((row: any) => (
                  <tr key={row.id} className="border-b">
                    <td className="py-1.5 font-medium">{row.machineCode || row.machineName || '-'}</td>
                    <td className="py-1.5 font-mono text-xs">{row.startTime ? formatDateTime(row.startTime) : '-'}</td>
                    <td className="py-1.5 font-mono text-xs">{row.endTime ? formatDateTime(row.endTime) : 'Ongoing'}</td>
                    <td className="py-1.5 text-right">{row.durationMin ?? '-'}</td>
                    <td className="py-1.5">
                      <span className={['text-xs px-2 py-0.5 rounded-full font-medium', CATEGORY_COLORS[row.reasonCategory] ?? ''].join(' ')}>
                        {CATEGORY_LABELS[row.reasonCategory] ?? row.reasonCategory}
                      </span>
                    </td>
                    <td className="py-1.5 text-muted-foreground text-xs">{row.description || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
