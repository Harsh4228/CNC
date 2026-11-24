import { useState } from 'react'
import { ColumnDef } from '@tanstack/react-table'
import { DataTable } from '@/components/shared/DataTable'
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
  NOT_GIVEN: 'Reason not given',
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

  const { data, isLoading, isError, refetch, isFetching , error: tableReadError0 } = useQuery({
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
              <DataTable<(typeof hourlyGrid)[number]> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void refetch() }} tableId="shopfloor-downtime-hourly"
                data={hourlyGrid}
                columns={[
                  {
                      accessorKey: 'slot', header: 'Time', cell: ({ row }) => <span className="font-mono">{row.original.slot}</span>
                  },
                  ...CATEGORIES.map((category): ColumnDef<(typeof hourlyGrid)[number]> => ({
                      id: category,
                      header: CATEGORY_LABELS[category],
                      accessorFn: (row) => row[category] ?? 0,
                      meta: { filterType: 'number' },
                      cell: ({ getValue }) => {
                          const value = Number(getValue());
                          return <span className={value > 0 ? 'font-medium text-red-700' : 'text-muted-foreground'}>{value > 0 ? value : '-'}</span>;
                      },
                  })),
                  {
                      accessorKey: 'total', header: 'Total', meta: { filterType: 'number' }, cell: ({ getValue }) => Number(getValue()) || '-'
                  },
              ]}
              />
              <div className="mt-3 flex flex-wrap gap-3 border-t pt-3 text-xs font-semibold">
                <span>TOTAL: {totalMin} min</span>
                {CATEGORIES.map((category) => <span key={category}>{CATEGORY_LABELS[category]}: {byCategory[category] ?? 0}</span>)}
              </div>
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
            <DataTable<NonNullable<typeof downtimeRows>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void refetch() }} tableId="pages-shopfloor-machine-downtime-report-detail-downtimerows" data={downtimeRows ?? []} columns={[
                {
                    id: 'machineCode', header: "Machine", accessorFn: (row, index) => row?.machineCode || row?.machineName, cell: ({ row: tableRow }) => {
                        const row = tableRow.original;
                        return <div className="py-1.5 font-medium">{row.machineCode || row.machineName || '-'}</div>;
                    }
                },
                {
                    id: 'startTime', header: "Start", accessorFn: (row, index) => row?.startTime, cell: ({ row: tableRow }) => {
                        const row = tableRow.original;
                        return <div className="py-1.5 font-mono text-xs">{row.startTime ? formatDateTime(row.startTime) : '-'}</div>;
                    }
                },
                {
                    id: 'endTime', header: "End", accessorFn: (row, index) => row?.endTime, cell: ({ row: tableRow }) => {
                        const row = tableRow.original;
                        return <div className="py-1.5 font-mono text-xs">{row.endTime ? formatDateTime(row.endTime) : 'Ongoing'}</div>;
                    }
                },
                {
                    id: 'durationMin', header: "Duration (min)", accessorFn: (row, index) => row?.durationMin, cell: ({ row: tableRow }) => {
                        const row = tableRow.original;
                        return <div className="py-1.5 text-right">{row.durationMin ?? '-'}</div>;
                    }, meta: { filterType: 'number' }
                },
                {
                    id: 'reasonCategory', header: "Category", accessorFn: (row, index) => CATEGORY_LABELS[row?.reasonCategory] ?? row?.reasonCategory, cell: ({ row: tableRow }) => {
                        const row = tableRow.original;
                        return <div className="py-1.5"><span className={['text-xs px-2 py-0.5 rounded-full font-medium', CATEGORY_COLORS[row.reasonCategory] ?? ''].join(' ')}>
                                    {CATEGORY_LABELS[row.reasonCategory] ?? row.reasonCategory}
                                  </span></div>;
                    }
                },
                {
                    id: 'description', header: "Remarks", accessorFn: (row, index) => row?.description, cell: ({ row: tableRow }) => {
                        const row = tableRow.original;
                        return <div className="py-1.5 text-muted-foreground text-xs">{row.description || '-'}</div>;
                    }
                }
            ]} />
          )}
        </CardContent>
      </Card>
    </div>
  )
}
