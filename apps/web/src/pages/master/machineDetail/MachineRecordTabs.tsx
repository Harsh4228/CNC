// Machine page tabs with the records of the machine: PM schedules, maintenance tickets, OEE with recent jobs, the
// job running now. Each loads its list when its tab is opened.
import { useQuery } from '@tanstack/react-query'
import { Wrench, Calendar, BarChart2, Layers } from 'lucide-react'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { masterApi, maintenanceApi, productionApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

export interface PmRow {
  id: string; pmType: string; frequencyDays: number | null; lastDoneAt?: string | null; nextDueAt?: string | null
  basis?: 'DAYS' | 'RUNNING_HOURS'; frequencyHours?: number | null
  hours?: { hoursRun: number; isOverdue: boolean } | null
}
interface TicketRow { id: string; ticketNo: string; ticketType: string; priority: string; reportedAt: string; status: string; description?: string | null }
interface JobRow {
  id: string; jcNo: string; woId?: string; workOrder?: { woNo: string } | null; operation?: { name: string } | null
  operator?: { name: string } | null; plannedQty?: number | string; goodQty?: number | string | null; rejectQty?: number | string | null
  startedAt?: string | null; completedAt?: string | null; status: string
}
interface Oee { availability?: number | string | null; performance?: number | string | null; quality?: number | string | null; oee?: number | string | null }

/** Lists come back as an array or as a page ({ items }) */
const listOf = <T,>(d: unknown): T[] => (Array.isArray(d) ? d : ((d as { items?: T[] } | null)?.items ?? []))

/** PM schedules of the machine (the details tab reads the same list for "next PM due") */
export const usePmSchedules = (machineId: string) => useQuery({
  queryKey: ['machine-pm-schedules', machineId],
  queryFn: () => maintenanceApi.getPMSchedules({ machineId }),
  enabled: !!machineId,
  select: (d: unknown) => listOf<PmRow>(d),
})

export function MachinePmSchedules({ machineId }: { machineId: string }) {
  const { data: rows = [], error, refetch } = usePmSchedules(machineId)
  return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Wrench className="h-5 w-5" />
            Preventive Maintenance Schedules
          </CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
              <Calendar className="mb-2 h-8 w-8 opacity-40" />
              <p className="text-sm">No PM schedules configured for this machine.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <DataTable<PmRow, unknown> error={error ? String(error) : undefined} onRetry={() => { void refetch() }} tableId="pages-master-machine-detail-detail-2" data={rows} columns={[
                  {
                      id: 'pmType', header: "PM Type", accessorFn: (pm) => pm?.pmType, cell: ({ row }) => {
                          const pm = row.original;
                          return <div className="py-2 font-medium">{pm.pmType}</div>;
                      }
                  },
                  {
                      id: 'frequencyDays', header: "Frequency", accessorFn: (pm) => pm?.frequencyDays, cell: ({ row }) => {
                          const pm = row.original;
                          return <div className="py-2 text-muted-foreground">
                {pm.basis === 'RUNNING_HOURS'
                  ? <>Every {pm.frequencyHours} running h{pm.hours && <> · <b className={pm.hours.isOverdue ? 'text-red-600' : ''}>{pm.hours.hoursRun} h run</b></>}</>
                  : <>Every {pm.frequencyDays} days</>}
              </div>;
                      }
                  },
                  {
                      id: 'lastDoneAt', header: "Last Done", accessorFn: (pm) => pm?.lastDoneAt, cell: ({ row }) => {
                          const pm = row.original;
                          return <div className="py-2">{formatDate(pm.lastDoneAt) || '—'}</div>;
                      }
                  },
                  {
                      id: 'nextDueAt', header: "Next Due", accessorFn: (pm) => pm?.nextDueAt, meta: { filterType: 'date' }, cell: ({ row }) => {
                          const pm = row.original;
                          return <div className="py-2">{formatDate(pm.nextDueAt) || '—'}</div>;
                      }
                  },
                  {
                      id: 'column4', header: "Status", accessorFn: (pm) => { const isOverdue = pm?.nextDueAt && new Date(pm?.nextDueAt) < new Date(); return isOverdue ? 'Overdue' : 'Scheduled'; }, cell: ({ row }) => {
                          const pm = row.original;
                          const isOverdue = pm.nextDueAt && new Date(pm.nextDueAt) < new Date();
                          return <div className="py-2"><Badge variant={isOverdue ? 'destructive' : 'outline'}>
                                              {isOverdue ? 'Overdue' : 'Scheduled'}
                                            </Badge></div>;
                      }
                  }
              ]} />
            </div>
          )}
        </CardContent>
      </Card>
  )
}

export function MachineTickets({ machineId }: { machineId: string }) {
  const { data: rows = [], error, refetch } = useQuery({
    queryKey: ['machine-maintenance-history', machineId],
    queryFn: () => maintenanceApi.getTickets({ machineId }),
    select: (d: unknown) => listOf<TicketRow>(d),
  })
  return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Layers className="h-5 w-5" />
            Maintenance Ticket History
          </CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
              <Wrench className="mb-2 h-8 w-8 opacity-40" />
              <p className="text-sm">No maintenance tickets recorded for this machine.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <DataTable<TicketRow, unknown> error={error ? String(error) : undefined} onRetry={() => { void refetch() }} tableId="pages-master-machine-detail-detail-3" data={rows} columns={[
                  {
                      id: 'ticketNo', header: "Ticket No.", accessorFn: (ticket) => ticket?.ticketNo, cell: ({ row }) => {
                          const ticket = row.original;
                          return <div className="py-2 font-mono text-xs">{ticket.ticketNo}</div>;
                      }
                  },
                  {
                      id: 'ticketType', header: "Type", accessorFn: (ticket) => ticket?.ticketType, cell: ({ row }) => {
                          const ticket = row.original;
                          return <div className="py-2">{ticket.ticketType}</div>;
                      }
                  },
                  {
                      id: 'priority', header: "Priority", accessorFn: (ticket) => ticket?.priority, cell: ({ row }) => {
                          const ticket = row.original;
                          return <div className="py-2"><StatusBadge status={ticket.priority}/></div>;
                      }
                  },
                  {
                      id: 'reportedAt', header: "Reported", accessorFn: (ticket) => ticket?.reportedAt, cell: ({ row }) => {
                          const ticket = row.original;
                          return <div className="py-2 text-muted-foreground">{formatDate(ticket.reportedAt)}</div>;
                      }
                  },
                  {
                      id: 'status', header: "Status", accessorFn: (ticket) => ticket?.status, cell: ({ row }) => {
                          const ticket = row.original;
                          return <div className="py-2"><StatusBadge status={ticket.status}/></div>;
                      }
                  },
                  {
                      id: 'description', header: "Description", accessorFn: (ticket) => ticket?.description, cell: ({ row }) => {
                          const ticket = row.original;
                          return <div className="py-2 max-w-xs truncate text-muted-foreground">{ticket.description}</div>;
                      }
                  }
              ]} />
            </div>
          )}
        </CardContent>
      </Card>
  )
}

export function MachineOee({ machineId }: { machineId: string }) {
  const { data: oeeData } = useQuery({
    queryKey: ['machine-oee', machineId],
    queryFn: () => masterApi.getMachineOEE(machineId),
  })
  const oee = ((oeeData as { oee?: Oee } | undefined)?.oee ?? oeeData) as Oee | undefined
  const { data: rows = [], error, refetch } = useQuery({
    queryKey: ['machine-history', machineId],
    queryFn: () => masterApi.getMachineHistory(machineId),
    select: (d: unknown) => ((d as { jobCards?: JobRow[] } | null)?.jobCards ?? (Array.isArray(d) ? (d as JobRow[]) : [])),
  })
  return (
      <div className="space-y-4">
        {oee ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Availability', value: oee.availability, color: 'text-blue-600' },
              { label: 'Performance', value: oee.performance, color: 'text-green-600' },
              { label: 'Quality', value: oee.quality, color: 'text-purple-600' },
              { label: 'OEE', value: oee.oee, color: Number(oee.oee) >= 70 ? 'text-green-600' : 'text-destructive' },
            ].map(({ label, value, color }) => (
              <Card key={label}>
                <CardContent className="pt-6">
                  <p className="text-sm text-muted-foreground">{label}</p>
                  <p className={`mt-1 text-3xl font-bold ${color}`}>
                    {value != null ? `${Number(value).toFixed(1)}%` : '—'}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-10 text-muted-foreground">
              <BarChart2 className="mb-2 h-8 w-8 opacity-40" />
              <p className="text-sm">No job card data available to calculate OEE.</p>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart2 className="h-5 w-5" />
              Recent Job History
            </CardTitle>
          </CardHeader>
          <CardContent>
            {rows.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                <BarChart2 className="mb-2 h-8 w-8 opacity-40" />
                <p className="text-sm">No job history recorded for this machine.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <DataTable<JobRow, unknown> error={error ? String(error) : undefined} onRetry={() => { void refetch() }} tableId="pages-master-machine-detail-detail-4" data={rows} columns={[
                    {
                        id: 'jcNo', header: "Job Card", accessorFn: (jc) => jc?.jcNo, cell: ({ row }) => {
                            const jc = row.original;
                            return <div className="py-2 font-mono text-xs">{jc.jcNo}</div>;
                        }
                    },
                    {
                        id: 'operation', header: "Operation", accessorFn: (jc) => jc?.operation?.name, cell: ({ row }) => {
                            const jc = row.original;
                            return <div className="py-2">{jc.operation?.name ?? '-'}</div>;
                        }
                    },
                    {
                        id: 'operator', header: "Operator", accessorFn: (jc) => jc?.operator?.name, cell: ({ row }) => {
                            const jc = row.original;
                            return <div className="py-2">{jc.operator?.name ?? '-'}</div>;
                        }
                    },
                    {
                        id: 'goodQty', header: "Good", accessorFn: (jc) => jc?.goodQty, cell: ({ row }) => {
                            const jc = row.original;
                            return <div className="py-2 text-right">{jc.goodQty ?? '-'}</div>;
                        }, meta: { filterType: 'number' }
                    },
                    {
                        id: 'rejectQty', header: "Reject", accessorFn: (jc) => jc?.rejectQty, cell: ({ row }) => {
                            const jc = row.original;
                            return <div className="py-2 text-right text-destructive">{Number(jc.rejectQty) > 0 ? jc.rejectQty : '-'}</div>;
                        }, meta: { filterType: 'number' }
                    },
                    {
                        id: 'completedAt', header: "Completed", accessorFn: (jc) => jc?.completedAt, cell: ({ row }) => {
                            const jc = row.original;
                            return <div className="py-2 text-muted-foreground">{formatDate(jc.completedAt)}</div>;
                        }
                    },
                    {
                        id: 'status', header: "Status", accessorFn: (jc) => jc?.status, cell: ({ row }) => {
                            const jc = row.original;
                            return <div className="py-2"><StatusBadge status={jc.status}/></div>;
                        }
                    }
                ]} />
              </div>
            )}
          </CardContent>
        </Card>
      </div>
  )
}

export function MachineCurrentJobs({ machineId }: { machineId: string }) {
  const { data: rows = [], error, refetch } = useQuery({
    queryKey: ['machine-active-jobs', machineId],
    queryFn: () => productionApi.getJobCards({ machineId, status: 'IN_PROGRESS' }),
    select: (d: unknown) => listOf<JobRow>(d),
  })
  return (
      <Card>
        <CardHeader>
          <CardTitle>Active Job Cards on This Machine</CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
              <Layers className="mb-2 h-8 w-8 opacity-40" />
              <p className="text-sm">No job currently running on this machine.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <DataTable<JobRow, unknown> error={error ? String(error) : undefined} onRetry={() => { void refetch() }} tableId="pages-master-machine-detail-detail-5" data={rows} columns={[
                  {
                      id: 'jcNo', header: "Job Card No.", accessorFn: (jc) => jc?.jcNo, cell: ({ row }) => {
                          const jc = row.original;
                          return <div className="py-2 font-mono text-xs">{jc.jcNo}</div>;
                      }
                  },
                  {
                      id: 'workOrder', header: "Batch", accessorFn: (jc) => jc?.workOrder?.woNo ?? jc?.woId, cell: ({ row }) => {
                          const jc = row.original;
                          return <div className="py-2 font-mono text-xs">{jc.workOrder?.woNo ?? jc.woId}</div>;
                      }
                  },
                  {
                      id: 'operation', header: "Operation", accessorFn: (jc) => jc?.operation?.name, cell: ({ row }) => {
                          const jc = row.original;
                          return <div className="py-2">{jc.operation?.name ?? '-'}</div>;
                      }
                  },
                  {
                      id: 'operator', header: "Operator", accessorFn: (jc) => jc?.operator?.name, cell: ({ row }) => {
                          const jc = row.original;
                          return <div className="py-2">{jc.operator?.name ?? '-'}</div>;
                      }
                  },
                  {
                      id: 'plannedQty', header: "Planned Qty", accessorFn: (jc) => jc?.plannedQty, meta: { filterType: 'number' }, cell: ({ row }) => {
                          const jc = row.original;
                          return <div className="py-2 text-right">{jc.plannedQty}</div>;
                      }
                  },
                  {
                      id: 'goodQty', header: "Good Qty", accessorFn: (jc) => jc?.goodQty, meta: { filterType: 'number' }, cell: ({ row }) => {
                          const jc = row.original;
                          return <div className="py-2 text-right">{jc.goodQty}</div>;
                      }
                  },
                  {
                      id: 'startedAt', header: "Started At", accessorFn: (jc) => jc?.startedAt, cell: ({ row }) => {
                          const jc = row.original;
                          return <div className="py-2 text-muted-foreground">{formatDate(jc.startedAt)}</div>;
                      }, meta: { filterType: 'date' }
                  },
                  {
                      id: 'status', header: "Status", accessorFn: (jc) => jc?.status, cell: ({ row }) => {
                          const jc = row.original;
                          return <div className="py-2"><StatusBadge status={jc.status}/></div>;
                      }
                  }
              ]} />
            </div>
          )}
        </CardContent>
      </Card>
  )
}
