import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Wrench, Calendar, BarChart2, Layers, IndianRupee } from 'lucide-react'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { masterApi, maintenanceApi, productionApi } from '@/lib/api'
import { formatDate, formatCurrency } from '@/lib/utils'
import { usePermissions } from '@/hooks/usePermissions'
import { useAuth } from '@/hooks/useAuth'
import { COST_BASIS_LABEL, enumLabel } from '@/lib/machineCost'
import { useEditMode, useEditSection } from '@/components/shared/EditMode'
import { DetailPage, DetailHeader } from '@/components/shared/DetailPage'
import {
  MachineFields, machineSchema, machineToForm, machinePayload, machineErrorMessage, EMPTY_MACHINE, type MachineFormData,
} from './MachineFields'
import type { Machine } from '@/types'

/**
 * Machine page: opens in VIEW mode. "Edit" (or ?mode=edit from the list) turns the Details and Costs tabs into
 * the machine's fields; the one "Save" in the sticky top bar saves them.
 */
export default function MachineDetail() {
  return (
    <DetailPage>
      <MachineDetailPage />
    </DetailPage>
  )
}

function MachineDetailPage() {
  const { id } = useParams<{ id: string }>()
  const qc = useQueryClient()
  const { editing } = useEditMode()
  const [tab, setTab] = useState('details')

  // Cost data reaches only roles with costing.view (the API strips it for everyone else)
  const { canEdit, can } = usePermissions()

  const { data: machine, isLoading } = useQuery<Machine>({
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

  const costs = machine?.costs ?? []
  const rate = machine?.rate // computed by the API; absent for roles without cost access

  // Nearest upcoming PM due date from schedules
  const nextPmDue = (pmSchedules as any[])
    .filter((s: any) => s.nextDueAt)
    .sort((a: any, b: any) => new Date(a.nextDueAt).getTime() - new Date(b.nextDueAt).getTime())[0]
    ?.nextDueAt

  // ── Details + Costs: edited in place (edit mode), saved with the page's Save ─────
  // Cost fields only when the API sent the machine's cost data (cost roles); otherwise they are left untouched
  const withCosts = can('costing.view') && !!rate

  const form = useForm<MachineFormData>({ resolver: zodResolver(machineSchema), defaultValues: EMPTY_MACHINE })
  const { handleSubmit, reset, formState: { isDirty } } = form

  // The form follows the saved machine; fields you changed and haven't saved are kept
  useEffect(() => {
    if (machine) reset(machineToForm(machine), isDirty ? { keepDirtyValues: true } : undefined)
  }, [machine, editing]) // eslint-disable-line react-hooks/exhaustive-deps

  const updateMutation = useMutation({
    mutationFn: (d: MachineFormData) => masterApi.updateMachine(id!, machinePayload(d, withCosts)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['machines'] })
      qc.invalidateQueries({ queryKey: ['machine', id] })
    },
  })

  useEditSection('details', isDirty, {
    save: () => new Promise<void>((resolve, reject) => {
      handleSubmit(
        async d => {
          try { await updateMutation.mutateAsync(d); reset(d); resolve() } catch (e) { reject(new Error(machineErrorMessage(e))) }
        },
        () => { setTab('details'); reject(new Error('Check the highlighted fields on the Details tab')) },
      )()
    }),
    discard: () => { if (machine) reset(machineToForm(machine)) },
  })

  const editHint = <p className="text-xs text-indigo-700">Edit the fields below · saved with <b>Save</b> at the top</p>

  // ─────────────────────────────────────────────────────────────────────────

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="space-y-3">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-4 w-48" />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={setTab}>
        <DetailHeader
          breadcrumbs={[{ label: 'Master Data' }, { label: 'Machines', href: '/master/machines' }, { label: machine?.name ?? '' }]}
          title={machine?.name ?? ''}
          badges={machine && <>
            <StatusBadge status={machine.currentStatus} />
            {!machine.isActive && <Badge variant="secondary" className="text-xs">Inactive</Badge>}
          </>}
          subtitle={machine && <>
            Machine code <span className="font-mono text-foreground">{machine.code}</span>
            {' · '}{enumLabel(machine.controlType)} {enumLabel(machine.machineType)}
            {(machine.manufacturer || machine.model) && <> · {[machine.manufacturer, machine.model].filter(Boolean).join(' ')}</>}
            {machine.location && <> · {machine.location}</>}
          </>}
          backTo="/master/machines"
          canEdit={canEdit('master/machines')}
          tabs={[
            { value: 'details', label: 'Details' },
            ...(rate ? [{ value: 'costs', label: 'Costs' }] : []),
            { value: 'pm', label: 'PM Schedule' },
            { value: 'maintenance', label: 'Maintenance History' },
            { value: 'oee', label: 'OEE Analytics' },
            { value: 'current', label: 'Current Job' },
          ]}
        />

        {/* ── Details: read-only in view mode, the fields themselves in edit mode ── */}
        {/* Kept mounted (hidden) so unsaved changes survive switching tabs */}
        <TabsContent value="details" forceMount className="mt-4 data-[state=inactive]:hidden">
          {editing ? (
            <form className="space-y-4" onSubmit={e => e.preventDefault()}>
              {editHint}
              <MachineFields form={form} showCosts={withCosts} part="details" />
            </form>
          ) : <>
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
                  <span>{enumLabel(machine?.machineType)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Control</span>
                  <span>{enumLabel(machine?.controlType)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Controller</span>
                  <span>{machine?.controllerMake || '-'}</span>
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
                  <span className="text-muted-foreground">Connected Load (kW)</span>
                  <span>{machine?.energyRatingKw || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Axes / Spindle RPM</span>
                  <span>{machine?.numberOfAxes || '-'} / {machine?.spindleMaxRpm || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Spindle Power (kW)</span>
                  <span>{machine?.spindlePowerKw || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Tool Magazine</span>
                  <span>{machine?.toolMagazineCapacity || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Travel X / Y / Z (mm)</span>
                  <span>{[machine?.xTravelMm, machine?.yTravelMm, machine?.zTravelMm].map((v) => v || '-').join(' / ')}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Table Size</span>
                  <span>{machine?.tableSize || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Max Job Weight (kg)</span>
                  <span>{machine?.maxJobWeightKg || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Max Turning Dia (mm)</span>
                  <span>{machine?.maxTurningDiaMm || '-'}</span>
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
          {machine?.notes && (
            <Card className="mt-4">
              <CardHeader><CardTitle>Notes</CardTitle></CardHeader>
              <CardContent><p className="whitespace-pre-wrap text-sm">{machine.notes}</p></CardContent>
            </Card>
          )}
          </>}
        </TabsContent>

        {/* ── Costs: read-only in view mode, asset cost / cost heads / rate in edit mode ── */}
        {rate && <TabsContent value="costs" forceMount className="mt-4 space-y-4 data-[state=inactive]:hidden">
          {editing && withCosts ? (
            <form className="space-y-4" onSubmit={e => e.preventDefault()}>
              {editHint}
              <MachineFields form={form} showCosts={withCosts} part="costs" />
            </form>
          ) : <>
          <div className="grid gap-4 sm:grid-cols-4">
            {[
              { label: 'Running cost / hr', value: rate?.running },
              { label: 'Depreciation / hr', value: rate?.depreciation },
              { label: 'Machine hour rate (computed)', value: rate?.total },
              { label: 'Fixed hourly rate', value: machine?.hourlyRate != null ? Number(machine.hourlyRate) : null },
            ].map(({ label, value }) => (
              <Card key={label}>
                <CardContent className="pt-6">
                  <p className="text-sm text-muted-foreground">{label}</p>
                  <p className="mt-1 text-2xl font-bold">{value != null ? formatCurrency(value) : '—'}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader><CardTitle>Asset</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Purchase Cost</span>
                  <span>{formatCurrency(Number(machine?.purchaseCost ?? 0))}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Installation Cost</span>
                  <span>{formatCurrency(Number(machine?.installationCost ?? 0))}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Salvage Value</span>
                  <span>{formatCurrency(Number(machine?.salvageValue ?? 0))}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Useful Life</span>
                  <span>{machine?.usefulLifeYears ? `${machine.usefulLifeYears} yrs` : '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Depreciation Rate</span>
                  <span>{machine?.depreciationRate ? `${machine.depreciationRate}%` : '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Hours / Month</span>
                  <span>{rate?.hoursPerMonth ?? '-'}</span>
                </div>
              </CardContent>
            </Card>

            <Card className="md:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <IndianRupee className="h-5 w-5" />
                  Running Cost Heads
                </CardTitle>
              </CardHeader>
              <CardContent>
                {costs.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                    <IndianRupee className="mb-2 h-8 w-8 opacity-40" />
                    <p className="text-sm">No cost heads assigned to this machine.</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b">
                          <th className="pb-2 text-left font-medium text-muted-foreground">Cost Head</th>
                          <th className="pb-2 text-left font-medium text-muted-foreground">Category</th>
                          <th className="pb-2 text-right font-medium text-muted-foreground">Amount</th>
                          <th className="pb-2 text-right font-medium text-muted-foreground">₹ / hour</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {costs.map((c) => (
                          <tr key={c.id}>
                            <td className="py-2 font-medium">
                              {c.costHeadName}
                              {c.notes && <p className="text-xs font-normal text-muted-foreground">{c.notes}</p>}
                            </td>
                            <td className="py-2 text-muted-foreground">{enumLabel(c.category)}</td>
                            <td className="py-2 text-right">
                              {formatCurrency(Number(c.amount))}{' '}
                              <span className="text-xs text-muted-foreground">{COST_BASIS_LABEL[c.basis].replace('₹ ', '')}</span>
                            </td>
                            <td className="py-2 text-right font-mono">{formatCurrency(c.perHour)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
          </>}
        </TabsContent>}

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
