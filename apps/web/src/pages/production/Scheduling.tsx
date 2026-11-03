import { DataTable } from '@/components/shared/DataTable'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { productionApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { differenceInMinutes, startOfDay, parseISO } from 'date-fns'

const STATUS_COLORS: Record<string, string> = {
  IN_PROGRESS: 'bg-blue-500',
  PAUSED: 'bg-yellow-400',
  COMPLETED: 'bg-gray-400',
  ASSIGNED: 'bg-green-400',
  PENDING: 'bg-gray-300',
}

export default function Scheduling() {
  const [dateRange] = useState({ start: new Date().toISOString().split('T')[0], end: new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0] })

  const { data: scheduleData, isLoading } = useQuery({
    queryKey: ['schedule', dateRange],
    queryFn: () => productionApi.getSchedule(dateRange),
  })

  const { data: capacityData , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['machine-capacity'],
    queryFn: () => productionApi.getCapacity(),
  })

  const jobCards = Array.isArray(scheduleData) ? scheduleData : []
  const capacity = Array.isArray(capacityData) ? capacityData : []

  // Group by machineId
  const byMachine: Record<string, { machineId: string; label?: string; jobs: any[] }> = {}
  for (const jc of jobCards) {
    const mid = jc.machineId || 'UNASSIGNED'
    if (!byMachine[mid]) byMachine[mid] = { machineId: mid, label: jc.machineCode ?? jc.machineName, jobs: [] }
    byMachine[mid].jobs.push(jc)
  }

  const PIXELS_PER_HOUR = 60
  const HOURS_TO_SHOW = 24 * 7
  const totalWidth = HOURS_TO_SHOW * PIXELS_PER_HOUR
  const timelineStart = startOfDay(new Date())
  const todayOffset = differenceInMinutes(new Date(), timelineStart) / 60 * PIXELS_PER_HOUR

  const getBarStyle = (jc: any) => {
    if (!jc.startedAt) return { display: 'none' }
    const startTime = parseISO(jc.startedAt)
    const endTime = jc.completedAt ? parseISO(jc.completedAt) : new Date()
    const leftOffset = Math.max(0, differenceInMinutes(startTime, timelineStart)) / 60 * PIXELS_PER_HOUR
    const width = Math.max(20, differenceInMinutes(endTime, startTime) / 60 * PIXELS_PER_HOUR)
    return { left: `${leftOffset}px`, width: `${width}px` }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Production Scheduling"
        description="Gantt chart of machine and job card schedule"
        breadcrumbs={[{ label: 'Production' }, { label: 'Scheduling' }]}
      />

      <Card>
        <CardHeader><CardTitle>Gantt View (7 Days)</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? (
            <MachineLoader label="Loading schedule..." size="sm" />
          ) : (
            <div className="overflow-x-auto">
              <div style={{ minWidth: `${totalWidth + 200}px` }}>
                {/* Header: day labels */}
                <div className="flex" style={{ marginLeft: '200px' }}>
                  {Array.from({ length: 7 }).map((_, dayI) => (
                    <div key={dayI} className="text-xs text-muted-foreground border-l py-1 px-2 font-medium"
                      style={{ width: `${24 * PIXELS_PER_HOUR}px` }}>
                      Day {dayI + 1} (24h)
                    </div>
                  ))}
                </div>

                {/* Today line */}
                <div className="relative">
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-red-500 z-10"
                    style={{ left: `${200 + todayOffset}px` }}
                    title="Now"
                  />
                </div>

                {/* Machine rows */}
                {Object.values(byMachine).map(({ machineId, label, jobs }) => {
                  const cap = capacity.find((c: any) => c.machine?.id === machineId)
                  return (
                    <div key={machineId} className="flex items-center border-b" style={{ height: '48px' }}>
                      <div className="flex-shrink-0 w-[200px] px-3 text-sm font-medium truncate border-r bg-muted/30">
                        {label || cap?.machine?.code || cap?.machine?.name || (machineId === 'UNASSIGNED' ? 'Unassigned' : machineId.slice(0, 8))}
                      </div>
                      <div className="relative flex-1" style={{ height: '48px', width: `${totalWidth}px` }}>
                        {jobs.map((jc) => {
                          const barStyle = getBarStyle(jc)
                          return (
                            <div
                              key={jc.id}
                              className={cn(
                                'absolute top-1 h-9 rounded-md text-white text-xs flex items-center px-2 cursor-pointer hover:opacity-80 overflow-hidden',
                                STATUS_COLORS[jc.status] || 'bg-gray-400'
                              )}
                              style={barStyle}
                              title={`${jc.jcNo} · Seq ${jc.sequence}`}
                            >
                              {jc.jcNo}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}

                {Object.keys(byMachine).length === 0 && (
                  <div className="py-16 text-center text-muted-foreground">No scheduled jobs in this period</div>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Machine Capacity */}
      <Card>
        <CardHeader><CardTitle>Machine Load</CardTitle></CardHeader>
        <CardContent>
          <DataTable<NonNullable<typeof capacity>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-production-scheduling-detail-1" data={capacity ?? []} columns={[
              {
                  id: 'machine', header: "Machine", accessorFn: (c, index) => [c?.machine?.code, c?.machine?.name]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                      const c = row.original;
                      return <div className="py-2 font-medium">{c.machine?.code}— {c.machine?.name}</div>;
                  }
              },
              {
                  id: 'machine1', header: "Status", accessorFn: (c, index) => c?.machine?.status, cell: ({ row }) => {
                      const c = row.original;
                      return <div className="py-2"><StatusBadge status={c.machine?.status || ''}/></div>;
                  }
              },
              {
                  id: 'assignedJobs', header: "Assigned Jobs", accessorFn: (c, index) => c?.assignedJobs, cell: ({ row }) => {
                      const c = row.original;
                      return <div className="py-2 text-right">{c.assignedJobs}</div>;
                  }
              },
              {
                  id: 'capacityHours', header: "Capacity (hrs/shift)", accessorFn: (c, index) => c?.capacityHours, cell: ({ row }) => {
                      const c = row.original;
                      return <div className="py-2 text-right">{c.capacityHours ?? '—'}</div>;
                  }, meta: { filterType: 'number' }
              }
          ]} />
        </CardContent>
      </Card>
    </div>
  )
}
