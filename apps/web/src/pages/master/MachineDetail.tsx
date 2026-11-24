import { TabletPinButton } from '@/components/shared/TabletPinButton'
import { DataTable } from '@/components/shared/DataTable'
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Wrench, Calendar, BarChart2, Layers, IndianRupee, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PasswordConfirmDialog } from '@/components/shared/PasswordConfirmDialog'
import { toast } from '@/components/ui/use-toast'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MachineLoader } from '@/components/shared/MachineLoader'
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
import { MachineConnectionTab } from './MachineConnectionTab'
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
  const navigate = useNavigate()
  const [deleteOpen, setDeleteOpen] = useState(false)

  // Cost data reaches only roles with costing.view (the API strips it for everyone else)
  const { canEdit, can } = usePermissions()
  const { user } = useAuth()
  const machineConnect = !!user?.company?.modules.includes('machine_connect')

  const { data: machine, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery<Machine>({
    queryKey: ['machine', id],
    queryFn: () => masterApi.getMachine(id!),
    enabled: !!id,
  })

  const { data: pmSchedules = [] , error: tableReadError1, refetch: retryReadTable1 } = useQuery({
    queryKey: ['machine-pm-schedules', id],
    queryFn: () => maintenanceApi.getPMSchedules({ machineId: id }),
    enabled: !!id,
    select: (d: any) => Array.isArray(d) ? d : d?.items ?? [],
  })

  const { data: maintenanceTickets = [] , error: tableReadError2, refetch: retryReadTable2 } = useQuery({
    queryKey: ['machine-maintenance-history', id],
    queryFn: () => maintenanceApi.getTickets({ machineId: id }),
    enabled: !!id,
    select: (d: any) => Array.isArray(d) ? d : d?.items ?? [],
  })

  const { data: activeJobCards = [] , error: tableReadError4, refetch: retryReadTable4 } = useQuery({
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

  const { data: machineHistory = [] , error: tableReadError3, refetch: retryReadTable3 } = useQuery({
    queryKey: ['machine-history', id],
    queryFn: () => masterApi.getMachineHistory(id!),
    enabled: !!id,
    select: (d: any) => d?.jobCards ?? d ?? [],
  })

  // { oee, availability, performance, quality, … } — `oee` inside it is the OEE %, not a wrapper; null = no data
  const oee = (oeeData && typeof oeeData === 'object' ? oeeData : null) as { oee: number; availability: number; performance: number; quality: number } | null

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

  if (isLoading) return <MachineLoader label="Loading machine..." />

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
            ...(machineConnect ? [{ value: 'connection', label: 'Machine connection' }] : []),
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
          {(canEdit('master/machines') || can('machines.delete')) && machine && (
            <div className="mb-4 flex flex-wrap justify-end gap-2">
              {canEdit('master/machines') && <TabletPinButton what={machine.code} save={(pin) => masterApi.setMachineTabletPin(machine.id, pin)} />}
              {can('machines.delete') && (
                <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setDeleteOpen(true)}>
                  <Trash2 className="mr-2 h-4 w-4" />Delete
                </Button>
              )}
            </div>
          )}
          {machine && (
            <PasswordConfirmDialog
              open={deleteOpen}
              onOpenChange={setDeleteOpen}
              title={`Delete ${machine.code}?`}
              description={<>
                <b>{machine.name}</b> is removed with its cost lines. If it already has production or maintenance history
                it is <b>deactivated</b> instead, so those records stay correct.
              </>}
              onConfirm={async (password) => {
                const r = await masterApi.deleteMachine(machine.id, password)
                void qc.invalidateQueries({ queryKey: ['machines'] })
                toast(r.deleted
                  ? { title: `${machine.code} deleted` }
                  : { title: `${machine.code} deactivated`, description: 'It has history, so it was kept (inactive) to keep those records right.' })
                navigate('/master/machines', { replace: true })
              }}
            />
          )}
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
                    <DataTable<NonNullable<typeof costs>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-master-machine-detail-detail-1" data={costs ?? []} columns={[
                        {
                            id: 'costHeadName', header: "Cost Head", accessorFn: (c, index) => c?.costHeadName, meta: { filterType: 'number' }, cell: ({ row }) => {
                                const c = row.original;
                                return <div className="py-2 font-medium">{c.costHeadName}{c.notes && <p className="text-xs font-normal text-muted-foreground">{c.notes}</p>}</div>;
                            }
                        },
                        {
                            id: 'category', header: "Category", accessorFn: (c, index) => c?.category, cell: ({ row }) => {
                                const c = row.original;
                                return <div className="py-2 text-muted-foreground">{enumLabel(c.category)}</div>;
                            }
                        },
                        {
                            id: 'amount', header: "Amount", accessorFn: (c, index) => Number(c?.amount), meta: { filterType: 'number' }, cell: ({ row }) => {
                                const c = row.original;
                                return <div className="py-2 text-right">{formatCurrency(Number(c.amount))}{' '}<span className="text-xs text-muted-foreground">{COST_BASIS_LABEL[c.basis].replace('₹ ', '')}</span></div>;
                            }
                        },
                        {
                            id: 'perHour', header: "₹ / hour", accessorFn: (c, index) => c?.perHour, cell: ({ row }) => {
                                const c = row.original;
                                return <div className="py-2 text-right font-mono">{formatCurrency(c.perHour)}</div>;
                            }
                        }
                    ]} />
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
                  <DataTable<NonNullable<any[]>[number], unknown> error={tableReadError1 ? String(tableReadError1) : undefined} onRetry={() => { void retryReadTable1() }} tableId="pages-master-machine-detail-detail-2" data={(pmSchedules as any[]) ?? []} columns={[
                      {
                          id: 'pmType', header: "PM Type", accessorFn: (pm, index) => pm?.pmType, cell: ({ row }) => {
                              const pm = row.original;
                              return <div className="py-2 font-medium">{pm.pmType}</div>;
                          }
                      },
                      {
                          id: 'frequencyDays', header: "Frequency", accessorFn: (pm, index) => pm?.frequencyDays, cell: ({ row }) => {
                              const pm = row.original;
                              return <div className="py-2 text-muted-foreground">
                                {pm.basis === 'RUNNING_HOURS'
                                  ? <>Every {pm.frequencyHours} running h{pm.hours && <> · <b className={pm.hours.isOverdue ? 'text-red-600' : ''}>{pm.hours.hoursRun} h run</b></>}</>
                                  : <>Every {pm.frequencyDays} days</>}
                              </div>;
                          }
                      },
                      {
                          id: 'lastDoneAt', header: "Last Done", accessorFn: (pm, index) => pm?.lastDoneAt, cell: ({ row }) => {
                              const pm = row.original;
                              return <div className="py-2">{formatDate(pm.lastDoneAt) || '—'}</div>;
                          }
                      },
                      {
                          id: 'nextDueAt', header: "Next Due", accessorFn: (pm, index) => pm?.nextDueAt, meta: { filterType: 'date' }, cell: ({ row }) => {
                              const pm = row.original;
                              return <div className="py-2">{formatDate(pm.nextDueAt) || '—'}</div>;
                          }
                      },
                      {
                          id: 'column4', header: "Status", accessorFn: (pm, index) => { const isOverdue = pm?.nextDueAt && new Date(pm?.nextDueAt) < new Date(); return isOverdue ? 'Overdue' : 'Scheduled'; }, cell: ({ row }) => {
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
                  <DataTable<NonNullable<any[]>[number], unknown> error={tableReadError2 ? String(tableReadError2) : undefined} onRetry={() => { void retryReadTable2() }} tableId="pages-master-machine-detail-detail-3" data={(maintenanceTickets as any[]) ?? []} columns={[
                      {
                          id: 'ticketNo', header: "Ticket No.", accessorFn: (ticket, index) => ticket?.ticketNo, cell: ({ row }) => {
                              const ticket = row.original;
                              return <div className="py-2 font-mono text-xs">{ticket.ticketNo}</div>;
                          }
                      },
                      {
                          id: 'ticketType', header: "Type", accessorFn: (ticket, index) => ticket?.ticketType, cell: ({ row }) => {
                              const ticket = row.original;
                              return <div className="py-2">{ticket.ticketType}</div>;
                          }
                      },
                      {
                          id: 'priority', header: "Priority", accessorFn: (ticket, index) => ticket?.priority, cell: ({ row }) => {
                              const ticket = row.original;
                              return <div className="py-2"><StatusBadge status={ticket.priority}/></div>;
                          }
                      },
                      {
                          id: 'reportedAt', header: "Reported", accessorFn: (ticket, index) => ticket?.reportedAt, cell: ({ row }) => {
                              const ticket = row.original;
                              return <div className="py-2 text-muted-foreground">{formatDate(ticket.reportedAt)}</div>;
                          }
                      },
                      {
                          id: 'status', header: "Status", accessorFn: (ticket, index) => ticket?.status, cell: ({ row }) => {
                              const ticket = row.original;
                              return <div className="py-2"><StatusBadge status={ticket.status}/></div>;
                          }
                      },
                      {
                          id: 'description', header: "Description", accessorFn: (ticket, index) => ticket?.description, cell: ({ row }) => {
                              const ticket = row.original;
                              return <div className="py-2 max-w-xs truncate text-muted-foreground">{ticket.description}</div>;
                          }
                      }
                  ]} />
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── OEE Analytics ───────────────────────────────────── */}
        <TabsContent value="oee" className="mt-4">
          <div className="space-y-4">
            {oee ? (
              <>
              <p className="text-sm text-muted-foreground">Last 30 days — the same calculation as Reports → OEE.</p>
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
              </>
            ) : (
              <Card>
                <CardContent className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                  <BarChart2 className="mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm">No production or downtime on this machine in the last 30 days.</p>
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
                    <DataTable<NonNullable<any[]>[number], unknown> error={tableReadError3 ? String(tableReadError3) : undefined} onRetry={() => { void retryReadTable3() }} tableId="pages-master-machine-detail-detail-4" data={(machineHistory as any[]) ?? []} columns={[
                        {
                            id: 'jcNo', header: "Job Card", accessorFn: (jc, index) => jc?.jcNo, cell: ({ row }) => {
                                const jc = row.original;
                                return <div className="py-2 font-mono text-xs">{jc.jcNo}</div>;
                            }
                        },
                        {
                            id: 'operation', header: "Operation", accessorFn: (jc, index) => jc?.operation?.name, cell: ({ row }) => {
                                const jc = row.original;
                                return <div className="py-2">{jc.operation?.name ?? '-'}</div>;
                            }
                        },
                        {
                            id: 'operator', header: "Operator", accessorFn: (jc, index) => jc?.operator?.name, cell: ({ row }) => {
                                const jc = row.original;
                                return <div className="py-2">{jc.operator?.name ?? '-'}</div>;
                            }
                        },
                        {
                            id: 'goodQty', header: "Good", accessorFn: (jc, index) => jc?.goodQty, cell: ({ row }) => {
                                const jc = row.original;
                                return <div className="py-2 text-right">{jc.goodQty ?? '-'}</div>;
                            }, meta: { filterType: 'number' }
                        },
                        {
                            id: 'rejectQty', header: "Reject", accessorFn: (jc, index) => jc?.rejectQty, cell: ({ row }) => {
                                const jc = row.original;
                                return <div className="py-2 text-right text-destructive">{Number(jc.rejectQty) > 0 ? jc.rejectQty : '-'}</div>;
                            }, meta: { filterType: 'number' }
                        },
                        {
                            id: 'completedAt', header: "Completed", accessorFn: (jc, index) => jc?.completedAt, cell: ({ row }) => {
                                const jc = row.original;
                                return <div className="py-2 text-muted-foreground">{formatDate(jc.completedAt)}</div>;
                            }
                        },
                        {
                            id: 'status', header: "Status", accessorFn: (jc, index) => jc?.status, cell: ({ row }) => {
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
                  <DataTable<NonNullable<any[]>[number], unknown> error={tableReadError4 ? String(tableReadError4) : undefined} onRetry={() => { void retryReadTable4() }} tableId="pages-master-machine-detail-detail-5" data={(activeJobCards as any[]) ?? []} columns={[
                      {
                          id: 'jcNo', header: "Job Card No.", accessorFn: (jc, index) => jc?.jcNo, cell: ({ row }) => {
                              const jc = row.original;
                              return <div className="py-2 font-mono text-xs">{jc.jcNo}</div>;
                          }
                      },
                      {
                          id: 'workOrder', header: "Work Order", accessorFn: (jc, index) => jc?.workOrder?.woNo ?? jc?.woId, cell: ({ row }) => {
                              const jc = row.original;
                              return <div className="py-2 font-mono text-xs">{jc.workOrder?.woNo ?? jc.woId}</div>;
                          }
                      },
                      {
                          id: 'operation', header: "Operation", accessorFn: (jc, index) => jc?.operation?.name, cell: ({ row }) => {
                              const jc = row.original;
                              return <div className="py-2">{jc.operation?.name ?? '-'}</div>;
                          }
                      },
                      {
                          id: 'operator', header: "Operator", accessorFn: (jc, index) => jc?.operator?.name, cell: ({ row }) => {
                              const jc = row.original;
                              return <div className="py-2">{jc.operator?.name ?? '-'}</div>;
                          }
                      },
                      {
                          id: 'plannedQty', header: "Planned Qty", accessorFn: (jc, index) => jc?.plannedQty, meta: { filterType: 'number' }, cell: ({ row }) => {
                              const jc = row.original;
                              return <div className="py-2 text-right">{jc.plannedQty}</div>;
                          }
                      },
                      {
                          id: 'goodQty', header: "Good Qty", accessorFn: (jc, index) => jc?.goodQty, meta: { filterType: 'number' }, cell: ({ row }) => {
                              const jc = row.original;
                              return <div className="py-2 text-right">{jc.goodQty}</div>;
                          }
                      },
                      {
                          id: 'startedAt', header: "Started At", accessorFn: (jc, index) => jc?.startedAt, cell: ({ row }) => {
                              const jc = row.original;
                              return <div className="py-2 text-muted-foreground">{formatDate(jc.startedAt)}</div>;
                          }, meta: { filterType: 'date' }
                      },
                      {
                          id: 'status', header: "Status", accessorFn: (jc, index) => jc?.status, cell: ({ row }) => {
                              const jc = row.original;
                              return <div className="py-2"><StatusBadge status={jc.status}/></div>;
                          }
                      }
                  ]} />
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Machine connection: what the machine reports, connector key, part count check ── */}
        {machineConnect && machine && (
          <TabsContent value="connection" className="mt-4">
            <MachineConnectionTab machineId={machine.id} machineCode={machine.code} canEdit={canEdit('master/machines')} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  )
}
