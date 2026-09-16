import { useParams, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Wrench, Calendar, BarChart2, Layers } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { masterApi, maintenanceApi, productionApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

export default function MachineDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()

  const { data: machine } = useQuery({
    queryKey: ['machine', id],
    queryFn: () => masterApi.getMachine(id!),
    enabled: !!id,
  })

  const { data: pmSchedules = [] } = useQuery({
    queryKey: ['machine-pm-schedules', id],
    queryFn: () => maintenanceApi.getPMSchedules({ machineId: id }),
    enabled: !!id,
    select: (d: any) => Array.isArray(d) ? d : d?.items ?? [],
  })

  const { data: maintenanceTickets = [] } = useQuery({
    queryKey: ['machine-maintenance-history', id],
    queryFn: () => maintenanceApi.getTickets({ machineId: id }),
    enabled: !!id,
    select: (d: any) => Array.isArray(d) ? d : d?.items ?? [],
  })

  const { data: activeJobCards = [] } = useQuery({
    queryKey: ['machine-active-jobs', id],
    queryFn: () => productionApi.getJobCards({ machineId: id, status: 'IN_PROGRESS' }),
    enabled: !!id,
    select: (d: any) => Array.isArray(d) ? d : d?.items ?? [],
  })

  const { data: oeeData } = useQuery({
    queryKey: ['machine-oee', id],
    queryFn: () => masterApi.getMachineOEE(id!),
    enabled: !!id,
  })

  const { data: machineHistory = [] } = useQuery({
    queryKey: ['machine-history', id],
    queryFn: () => masterApi.getMachineHistory(id!),
    enabled: !!id,
    select: (d: any) => d?.jobCards ?? d ?? [],
  })

  const oee = (oeeData as any)?.oee ?? oeeData

  // Nearest upcoming PM due date from schedules
  const nextPmDue = (pmSchedules as any[])
    .filter((s: any) => s.nextDueAt)
    .sort((a: any, b: any) => new Date(a.nextDueAt).getTime() - new Date(b.nextDueAt).getTime())[0]
    ?.nextDueAt

  return (
    <div className="space-y-6">
      <PageHeader
        title={machine?.name || ''}
        description={`${machine?.code} — ${machine?.machineType ?? ''}`}
        breadcrumbs={[
          { label: 'Master Data' },
          { label: 'Machines', href: '/master/machines' },
          { label: machine?.name || '' },
        ]}
        actions={
          <Button variant="outline" onClick={() => navigate('/master/machines')}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back
          </Button>
        }
      />

      <Tabs defaultValue="details">
        <TabsList>
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="pm">PM Schedule</TabsTrigger>
          <TabsTrigger value="maintenance">Maintenance History</TabsTrigger>
          <TabsTrigger value="oee">OEE Analytics</TabsTrigger>
          <TabsTrigger value="current">Current Job</TabsTrigger>
        </TabsList>

        {/* ── Details ────────────────────────────────────────── */}
        <TabsContent value="details" className="mt-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Machine Details</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Code</span>
                  <span className="font-mono">{machine?.code}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Type</span>
                  <span>{machine?.machineType}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Manufacturer</span>
                  <span>{machine?.manufacturer || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Model</span>
                  <span>{machine?.model || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Serial No.</span>
                  <span className="font-mono">{machine?.serialNo || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Location</span>
                  <span>{machine?.location || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Status</span>
                  <StatusBadge status={machine?.currentStatus || ''} />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Technical &amp; Maintenance</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Year of Manufacture</span>
                  <span>{machine?.yearOfManufacture || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Shift Capacity (hrs)</span>
                  <span>{machine?.shiftCapacityHours || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Energy Rating (kW)</span>
                  <span>{machine?.energyRatingKw || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Purchase Date</span>
                  <span>{formatDate(machine?.purchaseDate)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Warranty Expiry</span>
                  <span>{formatDate(machine?.warrantyExpiry)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">AMC Expiry</span>
                  <span>{formatDate(machine?.amcExpiry)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Next PM Due</span>
                  <span className={nextPmDue && new Date(nextPmDue) < new Date() ? 'text-destructive font-medium' : ''}>
                    {formatDate(nextPmDue)}
                  </span>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ── PM Schedule ────────────────────────────────────── */}
        <TabsContent value="pm" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Wrench className="h-5 w-5" />
                Preventive Maintenance Schedules
              </CardTitle>
            </CardHeader>
            <CardContent>
              {(pmSchedules as any[]).length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                  <Calendar className="mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm">No PM schedules configured for this machine.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="pb-2 text-left font-medium text-muted-foreground">PM Type</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Frequency</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Last Done</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Next Due</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(pmSchedules as any[]).map((pm: any) => {
                        const isOverdue = pm.nextDueAt && new Date(pm.nextDueAt) < new Date()
                        return (
                          <tr key={pm.id} className="py-2">
                            <td className="py-2 font-medium">{pm.pmType}</td>
                            <td className="py-2 text-muted-foreground">Every {pm.frequencyDays} days</td>
                            <td className="py-2">{formatDate(pm.lastDoneAt) || '—'}</td>
                            <td className="py-2">{formatDate(pm.nextDueAt) || '—'}</td>
                            <td className="py-2">
                              <Badge variant={isOverdue ? 'destructive' : 'outline'}>
                                {isOverdue ? 'Overdue' : 'Scheduled'}
                              </Badge>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Maintenance History ─────────────────────────────── */}
        <TabsContent value="maintenance" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Layers className="h-5 w-5" />
                Maintenance Ticket History
              </CardTitle>
            </CardHeader>
            <CardContent>
              {(maintenanceTickets as any[]).length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                  <Wrench className="mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm">No maintenance tickets recorded for this machine.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="pb-2 text-left font-medium text-muted-foreground">Ticket No.</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Type</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Priority</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Reported</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Status</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(maintenanceTickets as any[]).map((ticket: any) => (
                        <tr key={ticket.id}>
                          <td className="py-2 font-mono text-xs">{ticket.ticketNo}</td>
                          <td className="py-2">{ticket.ticketType}</td>
                          <td className="py-2">
                            <StatusBadge status={ticket.priority} />
                          </td>
                          <td className="py-2 text-muted-foreground">{formatDate(ticket.reportedAt)}</td>
                          <td className="py-2">
                            <StatusBadge status={ticket.status} />
                          </td>
                          <td className="py-2 max-w-xs truncate text-muted-foreground">{ticket.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── OEE Analytics ───────────────────────────────────── */}
        <TabsContent value="oee" className="mt-4">
          <div className="space-y-4">
            {oee ? (
              <div className="grid gap-4 sm:grid-cols-4">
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
                {(machineHistory as any[]).length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                    <BarChart2 className="mb-2 h-8 w-8 opacity-40" />
                    <p className="text-sm">No job history recorded for this machine.</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b">
                          <th className="pb-2 text-left font-medium text-muted-foreground">Job Card</th>
                          <th className="pb-2 text-left font-medium text-muted-foreground">Operation</th>
                          <th className="pb-2 text-left font-medium text-muted-foreground">Operator</th>
                          <th className="pb-2 text-right font-medium text-muted-foreground">Good</th>
                          <th className="pb-2 text-right font-medium text-muted-foreground">Reject</th>
                          <th className="pb-2 text-left font-medium text-muted-foreground">Completed</th>
                          <th className="pb-2 text-left font-medium text-muted-foreground">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {(machineHistory as any[]).map((jc: any) => (
                          <tr key={jc.id}>
                            <td className="py-2 font-mono text-xs">{jc.jcNo}</td>
                            <td className="py-2">{jc.operation?.name ?? '-'}</td>
                            <td className="py-2">{jc.operator?.name ?? '-'}</td>
                            <td className="py-2 text-right">{jc.goodQty ?? '-'}</td>
                            <td className="py-2 text-right text-destructive">{Number(jc.rejectQty) > 0 ? jc.rejectQty : '-'}</td>
                            <td className="py-2 text-muted-foreground">{formatDate(jc.completedAt)}</td>
                            <td className="py-2"><StatusBadge status={jc.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ── Current Job ─────────────────────────────────────── */}
        <TabsContent value="current" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Active Job Cards on This Machine</CardTitle>
            </CardHeader>
            <CardContent>
              {(activeJobCards as any[]).length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                  <Layers className="mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm">No job currently running on this machine.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="pb-2 text-left font-medium text-muted-foreground">Job Card No.</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Work Order</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Operation</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Operator</th>
                        <th className="pb-2 text-right font-medium text-muted-foreground">Planned Qty</th>
                        <th className="pb-2 text-right font-medium text-muted-foreground">Good Qty</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Started At</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(activeJobCards as any[]).map((jc: any) => (
                        <tr key={jc.id}>
                          <td className="py-2 font-mono text-xs">{jc.jcNo}</td>
                          <td className="py-2 font-mono text-xs">{jc.workOrder?.woNo ?? jc.woId}</td>
                          <td className="py-2">{jc.operation?.name ?? '-'}</td>
                          <td className="py-2">{jc.operator?.name ?? '-'}</td>
                          <td className="py-2 text-right">{jc.plannedQty}</td>
                          <td className="py-2 text-right">{jc.goodQty}</td>
                          <td className="py-2 text-muted-foreground">{formatDate(jc.startedAt)}</td>
                          <td className="py-2">
                            <StatusBadge status={jc.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
