/**
 * Setting Approval Report (F-QA-11): first-off / setting approval before production.
 * A new report is filled from the item's routing step — tooling, RPM, feed and coolant become the machine
 * settings, the dimensions linked to the step (with their computed limits and instrument) the product
 * characteristics. The setter records the observations; OK / NG is judged against the limits.
 * Opened prefilled with ?routingOperationId= (item Routing tab) or ?jobCardId= (job card).
 */
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, CheckCircle, XCircle, ClipboardCheck, Printer, Wand2, AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { masterApi, qualityApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'

const STATUS_COLORS: Record<string, string> = {
  PENDING: 'bg-yellow-100 text-yellow-800',
  INSPECTOR_APPROVED: 'bg-blue-100 text-blue-800',
  QUALITY_APPROVED: 'bg-green-100 text-green-800',
  REJECTED: 'bg-red-100 text-red-800',
}
const STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pending',
  INSPECTOR_APPROVED: 'Inspector Approved',
  QUALITY_APPROVED: 'Quality Approved',
  REJECTED: 'Rejected',
}

const OBS = 8
const EMPTY_MACHINE_PARAM = { seqNo: 1, tooling: '', rpm: '', feed: '', coolantRatio: '', checkPressure: '', remarks: '' }
const EMPTY_PRODUCT_PARAM = { seqNo: 1, productCharacteristic: '', productSpecification: '', toleranceUpperMm: '', toleranceLowerMm: '', instrument: '', observations: Array(OBS).fill('') }
const ALL_STATUSES = 'all'

function defaultMachineParams(n = 5) {
  return Array.from({ length: n }, (_, i) => ({ ...EMPTY_MACHINE_PARAM, seqNo: i + 1 }))
}
function defaultProductParams(n = 5) {
  return Array.from({ length: n }, (_, i) => ({ ...EMPTY_PRODUCT_PARAM, seqNo: i + 1, observations: Array(OBS).fill('') }))
}

const blankForm = () => ({
  itemCode: '', itemName: '', partNo: '', material: '', heatNo: '', lotNo: '',
  remarks: '', date: new Date().toISOString().split('T')[0],
  // Links set by the prefill (not typed)
  itemId: '', routingOperationId: '', jobCardId: '', operationId: '', machineId: '', operatorId: '',
})

/** Observation within the limits? null when it cannot be judged */
const judge = (v: string | number | null | undefined, upper: string | number | null | undefined, lower: string | number | null | undefined) => {
  if (v === '' || v == null || !Number.isFinite(Number(v))) return null
  const u = upper === '' || upper == null ? null : Number(upper)
  const l = lower === '' || lower == null ? null : Number(lower)
  if (u == null && l == null) return null
  return (u == null || Number(v) <= u + 1e-9) && (l == null || Number(v) >= l - 1e-9) ? 'OK' : 'NG'
}

type SAListItem = {
  id: string; approvalNo: string; itemCode?: string; itemName?: string
  machineCode?: string; machineName?: string; operatorName?: string
  date: string; status: string; createdAt: string
}

type SADetail = SAListItem & {
  partNo?: string; material?: string; heatNo?: string; lotNo?: string
  machineId?: string; operationId?: string; operatorId?: string; shiftId?: string
  remarks?: string; rejectionReason?: string
  inspectorApprovedAt?: string; qualityApprovedAt?: string; rejectedAt?: string
  /** Who approved / rejected (employee name, else the login) */
  inspectorName?: string | null; qualityName?: string | null; rejectedByName?: string | null
  machineParams: any[]; productParams: any[]
}

type Prefill = {
  header: Record<string, string | null>
  context: { step: string; machineType: string | null; machine: string | null; operator: string | null; jobCard: string | null; source: string }
  machineParams: any[]
  productParams: any[]
  warnings: string[]
}

/** Printable F-QA-11 sheet of a saved report. */
function printReport(sa: SADetail) {
  const e = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const head = [
    ['Approval No', sa.approvalNo], ['Date', sa.date?.split('T')[0]], ['Status', STATUS_LABELS[sa.status] ?? sa.status],
    ['Item Code', sa.itemCode], ['Item Name', sa.itemName], ['Part No', sa.partNo], ['Material', sa.material],
    ['Heat No', sa.heatNo], ['Lot No', sa.lotNo], ['Machine', sa.machineCode || sa.machineName], ['Operator', sa.operatorName],
  ]
  const machine = (sa.machineParams ?? []).map(p => `<tr><td>${e(p.seqNo)}</td><td>${e(p.tooling)}</td><td>${e(p.rpm)}</td><td>${e(p.feed)}</td><td>${e(p.coolantRatio)}</td><td>${e(p.checkPressure)}</td><td>${e(p.remarks)}</td></tr>`).join('')
  const product = (sa.productParams ?? []).map(p => {
    const obs = Array.from({ length: OBS }, (_, j) => {
      const v = p.observations?.[j]
      const ng = p.observationResults?.[j] === 'NG'
      return `<td class="c${ng ? ' ng' : ''}">${e(v ?? '')}</td>`
    }).join('')
    return `<tr><td>${e(p.seqNo)}</td><td>${e(p.productCharacteristic)}</td><td>${e(p.productSpecification)}</td><td class="c">${e(p.toleranceUpperMm ?? '')}</td><td class="c">${e(p.toleranceLowerMm ?? '')}</td><td>${e(p.instrument)}</td>${obs}<td class="c"><b>${e(p.result ?? '')}</b></td></tr>`
  }).join('')
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${e(sa.approvalNo)} — Setting Approval</title><style>
  body{font-family:Arial,sans-serif;font-size:11px;padding:18px;color:#111}
  h1{font-size:16px;text-align:center;margin:0}h2{font-size:11px;text-align:center;color:#555;margin:2px 0 12px;font-weight:normal}
  .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:4px 14px;margin-bottom:12px}.lbl{font-size:8.5px;color:#777;text-transform:uppercase}.val{font-weight:bold}
  table{width:100%;border-collapse:collapse;margin-bottom:12px}th,td{border:1px solid #999;padding:3px 5px;vertical-align:top}th{background:#eee;font-size:10px}
  .c{text-align:center}.ng{background:#fde2e2;color:#b00;font-weight:bold}h3{font-size:12px;margin:10px 0 4px}
  .sig{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:26px}.sig div{border-top:1px solid #333;padding-top:4px;text-align:center}
  @media print{body{padding:0}}</style></head><body>
  <h1>SETTING APPROVAL REPORT</h1><h2>Form F-QA-11 — first-off / setting approval</h2>
  <div class="grid">${head.map(([l, v]) => `<div><div class="lbl">${e(l)}</div><div class="val">${e(v || '—')}</div></div>`).join('')}</div>
  <h3>Machine settings</h3><table><thead><tr><th>Seq</th><th>Tooling</th><th>RPM</th><th>Feed</th><th>Coolant</th><th>Check pressure</th><th>Remarks</th></tr></thead><tbody>${machine || '<tr><td colspan="7" class="c">—</td></tr>'}</tbody></table>
  <h3>Product characteristics</h3><table><thead><tr><th>Seq</th><th>Characteristic</th><th>Specification</th><th>Upper limit</th><th>Lower limit</th><th>Instrument</th>${Array.from({ length: OBS }, (_, j) => `<th>${j + 1}</th>`).join('')}<th>Result</th></tr></thead><tbody>${product || `<tr><td colspan="${7 + OBS}" class="c">—</td></tr>`}</tbody></table>
  ${sa.remarks ? `<p><b>Remarks:</b> ${e(sa.remarks)}</p>` : ''}${sa.rejectionReason ? `<p><b>Rejected${sa.rejectedByName ? ` by ${e(sa.rejectedByName)}` : ''}${sa.rejectedAt ? ` on ${e(formatDateTime(sa.rejectedAt))}` : ''}:</b> ${e(sa.rejectionReason)}</p>` : ''}
  <div class="sig"><div>Setter / Operator</div><div>Inspector${sa.inspectorApprovedAt ? `<br><b>${e(sa.inspectorName ?? '')}</b><br>${e(formatDateTime(sa.inspectorApprovedAt))}` : ''}</div><div>Quality${sa.qualityApprovedAt ? `<br><b>${e(sa.qualityName ?? '')}</b><br>${e(formatDateTime(sa.qualityApprovedAt))}` : ''}</div></div>
  <script>window.onload=()=>window.print()</script></body></html>`
  const w = window.open('', '_blank')
  if (!w) { toast({ title: 'Allow pop-ups to print', variant: 'destructive' }); return }
  w.document.write(html)
  w.document.close()
}

export default function SettingApprovalReport() {
  const qc = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [viewItem, setViewItem] = useState<SADetail | null>(null)
  const [activeTab, setActiveTab] = useState('header')
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [rejectTarget, setRejectTarget] = useState<string | null>(null)

  // Form state
  const [form, setForm] = useState(blankForm)
  const [machineParams, setMachineParams] = useState(defaultMachineParams())
  const [productParams, setProductParams] = useState(defaultProductParams())
  const [prefillInfo, setPrefillInfo] = useState<Pick<Prefill, 'context' | 'warnings'> | null>(null)
  // "Fill from routing" pickers
  const [pickItemId, setPickItemId] = useState('')
  const [pickStepId, setPickStepId] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['setting-approvals', page, statusFilter],
    queryFn: () => qualityApi.getSettingApprovals({ page, pageSize: 20, ...(statusFilter && { status: statusFilter }) }),
  })

  const { data: steps = [] } = useQuery({
    queryKey: ['setting-approval-steps', pickItemId],
    queryFn: () => masterApi.getItemRouting(pickItemId),
    enabled: !!pickItemId,
    select: (r: any) => (r?.operations ?? []) as any[],
  })

  const openDetailMutation = useMutation({
    mutationFn: (id: string) => qualityApi.getSettingApproval(id),
    onSuccess: (d) => { setViewItem(d); setActiveTab('header') },
  })

  const openNew = () => {
    setForm(blankForm())
    setMachineParams(defaultMachineParams())
    setProductParams(defaultProductParams())
    setPrefillInfo(null)
    setPickItemId('')
    setPickStepId('')
    setActiveTab('header')
    setCreateOpen(true)
  }

  const applyPrefill = (p: Prefill) => {
    const h = Object.fromEntries(Object.entries(p.header).map(([k, v]) => [k, v ?? '']))
    setForm(f => ({ ...blankForm(), date: f.date, remarks: f.remarks, heatNo: f.heatNo, ...h }))
    setMachineParams(p.machineParams.length ? p.machineParams.map(m => ({ ...EMPTY_MACHINE_PARAM, ...m })) : defaultMachineParams())
    setProductParams(p.productParams.length
      ? p.productParams.map(r => ({
        ...r,
        toleranceUpperMm: r.toleranceUpperMm ?? '',
        toleranceLowerMm: r.toleranceLowerMm ?? '',
        observations: Array(OBS).fill(''),
      }))
      : defaultProductParams())
    setPrefillInfo({ context: p.context, warnings: p.warnings })
    if (p.header.itemId) setPickItemId(p.header.itemId)
    if (p.header.routingOperationId) setPickStepId(p.header.routingOperationId)
  }

  const prefillMutation = useMutation({
    mutationFn: (params: { routingOperationId?: string; jobCardId?: string }) => qualityApi.getSettingApprovalPrefill(params),
    onSuccess: (p: Prefill) => {
      applyPrefill(p)
      setActiveTab('product')
      setCreateOpen(true)
      toast({ title: 'Filled from the routing', description: `${p.context.step}: ${p.machineParams.length} machine setting row(s), ${p.productParams.length} characteristic(s). Record the observations.` })
    },
    onError: (e: any) => toast({ title: 'Could not fill the report', description: e?.response?.data?.message ?? e?.message, variant: 'destructive' }),
  })

  // Opened from the item's Routing tab (?routingOperationId=) or a job card (?jobCardId=)
  useEffect(() => {
    const routingOperationId = searchParams.get('routingOperationId') ?? undefined
    const jobCardId = searchParams.get('jobCardId') ?? undefined
    if (!routingOperationId && !jobCardId) return
    setForm(blankForm())
    prefillMutation.mutate({ routingOperationId, jobCardId })
    setSearchParams({}, { replace: true })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const hasRows = productParams.some(p => p.productCharacteristic || p.observations.some((o: string) => o !== ''))
    || machineParams.some(m => m.tooling || m.rpm || m.feed)
  const fillFromStep = () => {
    if (!pickStepId) return
    if (hasRows && !window.confirm('Replace the machine settings and characteristics with the ones of this routing step? Observations typed so far are cleared.')) return
    prefillMutation.mutate({ routingOperationId: pickStepId })
  }

  const createMutation = useMutation({
    mutationFn: () => qualityApi.createSettingApproval({
      ...form,
      machineParams: machineParams.map((p) => ({
        ...p,
        seqNo: Number(p.seqNo),
      })),
      productParams: productParams.map((p) => ({
        ...p,
        seqNo: Number(p.seqNo),
        toleranceUpperMm: p.toleranceUpperMm !== '' ? Number(p.toleranceUpperMm) : undefined,
        toleranceLowerMm: p.toleranceLowerMm !== '' ? Number(p.toleranceLowerMm) : undefined,
        observations: p.observations.map((v: string) => (v !== '' ? Number(v) : null)),
      })),
    }),
    onSuccess: (sa: SADetail) => {
      toast({ title: 'Setting Approval created', description: sa?.approvalNo })
      qc.invalidateQueries({ queryKey: ['setting-approvals'] })
      setCreateOpen(false)
      if (sa?.id) { setViewItem(sa); setActiveTab('header') }
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const inspectorApproveMutation = useMutation({
    mutationFn: (id: string) => qualityApi.inspectorApprove(id),
    onSuccess: (d) => { toast({ title: 'Inspector approved' }); qc.invalidateQueries({ queryKey: ['setting-approvals'] }); setViewItem(d) },
  })
  const qualityApproveMutation = useMutation({
    mutationFn: (id: string) => qualityApi.qualityApprove(id),
    onSuccess: (d) => { toast({ title: 'Quality approved' }); qc.invalidateQueries({ queryKey: ['setting-approvals'] }); setViewItem(d) },
  })
  const rejectMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => qualityApi.rejectSettingApproval(id, reason),
    onSuccess: () => { toast({ title: 'Rejected' }); qc.invalidateQueries({ queryKey: ['setting-approvals'] }); setRejectOpen(false); setViewItem(null) },
  })

  const columns: ColumnDef<SAListItem>[] = [
    {
      accessorKey: 'approvalNo',
      header: 'Approval No',
      cell: ({ getValue }) => <span className="font-mono font-bold text-sm">{getValue() as string}</span>,
    },
    { accessorKey: 'itemCode', header: 'Item Code' },
    { accessorKey: 'itemName', header: 'Item Name' },
    {
      id: 'machine',
      header: 'Machine',
      cell: ({ row }) => <span>{row.original.machineCode || row.original.machineName || '-'}</span>,
    },
    {
      accessorKey: 'date',
      header: 'Date',
      cell: ({ getValue }) => <span className="text-xs font-mono">{(getValue() as string)?.split('T')[0]}</span>,
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => {
        const s = getValue() as string
        return (
          <span className={['text-xs px-2 py-0.5 rounded-full font-medium', STATUS_COLORS[s] ?? ''].join(' ')}>
            {STATUS_LABELS[s] ?? s}
          </span>
        )
      },
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button variant="ghost" size="sm" onClick={() => openDetailMutation.mutate(row.original.id)}>
          <Eye className="h-3 w-3" />
        </Button>
      ),
    },
  ]

  function updateMachineParam(idx: number, field: string, val: string) {
    setMachineParams((prev) => prev.map((p, i) => i === idx ? { ...p, [field]: val } : p))
  }
  function updateProductParam(idx: number, field: string, val: string) {
    setProductParams((prev) => prev.map((p, i) => i === idx ? { ...p, [field]: val } : p))
  }
  function updateObservation(paramIdx: number, obsIdx: number, val: string) {
    setProductParams((prev) => prev.map((p, i) => {
      if (i !== paramIdx) return p
      const obs = [...p.observations]
      obs[obsIdx] = val
      return { ...p, observations: obs }
    }))
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Setting Approval Report"
        description="First-off and setting approval workflow — Form F-QA-11"
        breadcrumbs={[{ label: 'Quality' }, { label: 'Setting Approval' }]}
        actions={
          <Button onClick={openNew}>
            <Plus className="mr-2 h-4 w-4" />New Setting Approval
          </Button>
        }
      />

      {/* Filters */}
      <div className="flex gap-3">
        <Select value={statusFilter || ALL_STATUSES} onValueChange={v => { setStatusFilter(v === ALL_STATUSES ? '' : v); setPage(1) }}>
          <SelectTrigger className="w-44">
            <SelectValue placeholder="All Statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_STATUSES}>All Statuses</SelectItem>
            <SelectItem value="PENDING">Pending</SelectItem>
            <SelectItem value="INSPECTOR_APPROVED">Inspector Approved</SelectItem>
            <SelectItem value="QUALITY_APPROVED">Quality Approved</SelectItem>
            <SelectItem value="REJECTED">Rejected</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
      />

      {/* Create Modal */}
      <Modal open={createOpen} onOpenChange={setCreateOpen} title="New Setting Approval Report" size="lg">
        {/* Fill from the item's routing step */}
        <div className="mb-4 space-y-2 rounded-md border border-indigo-200 bg-indigo-50/50 p-3">
          <p className="flex items-center gap-1 text-xs font-medium text-indigo-900"><Wand2 className="h-3.5 w-3.5" />Fill from the item's routing step</p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[220px] flex-1">
              <ItemCombobox value={pickItemId} onChange={(v: string) => { setPickItemId(v); setPickStepId('') }} placeholder="Item…" />
            </div>
            <select value={pickStepId} onChange={e => setPickStepId(e.target.value)} disabled={!pickItemId}
              className="h-9 min-w-[200px] rounded-md border bg-background px-2 text-sm">
              <option value="">{pickItemId ? (steps.length ? '— operation —' : 'No routing steps') : 'Choose the item first'}</option>
              {steps.map((s: any) => <option key={s.id} value={s.id}>Op {s.sequence} — {s.operation?.name ?? 'Operation'}{s.machineType ? ` (${s.machineType})` : ''}</option>)}
            </select>
            <Button size="sm" onClick={fillFromStep} disabled={!pickStepId || prefillMutation.isPending}>
              {prefillMutation.isPending ? 'Filling…' : 'Fill'}
            </Button>
          </div>
          {prefillInfo && (
            <div className="space-y-0.5 text-xs">
              <p className="text-indigo-900">
                <b>{prefillInfo.context.step}</b>
                {prefillInfo.context.machine ? ` · machine ${prefillInfo.context.machine}` : prefillInfo.context.machineType ? ` · ${prefillInfo.context.machineType}` : ''}
                {prefillInfo.context.operator ? ` · operator ${prefillInfo.context.operator}` : ''}
                {prefillInfo.context.jobCard ? ` · job card ${prefillInfo.context.jobCard}` : ''}
              </p>
              {prefillInfo.warnings.map((w, i) => <p key={i} className="flex items-start gap-1 text-amber-800"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{w}</p>)}
            </div>
          )}
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
          <TabsList>
            <TabsTrigger value="header">Header</TabsTrigger>
            <TabsTrigger value="machine">Machine Settings</TabsTrigger>
            <TabsTrigger value="product">Product Characteristics</TabsTrigger>
          </TabsList>

          <TabsContent value="header">
            <div className="grid grid-cols-2 gap-3 text-sm">
              {[
                { label: 'Item Code', key: 'itemCode' }, { label: 'Item Name', key: 'itemName' },
                { label: 'Part No', key: 'partNo' }, { label: 'Material', key: 'material' },
                { label: 'Heat No', key: 'heatNo' }, { label: 'Lot No', key: 'lotNo' },
              ].map(({ label, key }) => (
                <div key={key} className="space-y-1">
                  <Label>{label}</Label>
                  <Input value={(form as any)[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
                </div>
              ))}
              <div className="space-y-1">
                <Label>Date</Label>
                <Input type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
              </div>
              <div className="space-y-1 col-span-2">
                <Label>Remarks</Label>
                <Input value={form.remarks} onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} />
              </div>
            </div>
          </TabsContent>

          <TabsContent value="machine">
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-muted">
                    <th className="border px-2 py-1">Seq</th>
                    <th className="border px-2 py-1">Tooling</th>
                    <th className="border px-2 py-1">RPM</th>
                    <th className="border px-2 py-1">Feed</th>
                    <th className="border px-2 py-1">Coolant</th>
                    <th className="border px-2 py-1">Check Pressure</th>
                    <th className="border px-2 py-1">Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {machineParams.map((p, i) => (
                    <tr key={i} className="border-b">
                      <td className="border px-1 py-0.5 text-center text-muted-foreground">{p.seqNo}</td>
                      {(['tooling', 'rpm', 'feed', 'coolantRatio', 'checkPressure', 'remarks'] as const).map((f) => (
                        <td key={f} className="border px-1 py-0.5">
                          <Input
                            value={(p as any)[f]}
                            onChange={(e) => updateMachineParam(i, f, e.target.value)}
                            className={`h-6 text-xs border-0 shadow-none px-1 ${f === 'tooling' ? 'min-w-[220px]' : ''}`}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <Button variant="outline" size="sm" className="mt-2" onClick={() => setMachineParams((p) => [...p, { ...EMPTY_MACHINE_PARAM, seqNo: p.length + 1 }])}>
                + Add Row
              </Button>
            </div>
          </TabsContent>

          <TabsContent value="product">
            <p className="mb-2 text-xs text-muted-foreground">Enter up to {OBS} observations per characteristic; green = within the limits, red = outside.</p>
            <div className="overflow-x-auto">
              <table className="text-xs border-collapse min-w-max">
                <thead>
                  <tr className="bg-muted">
                    <th className="border px-2 py-1">Seq</th>
                    <th className="border px-2 py-1">Characteristic</th>
                    <th className="border px-2 py-1">Specification</th>
                    <th className="border px-2 py-1">Upper limit</th>
                    <th className="border px-2 py-1">Lower limit</th>
                    <th className="border px-2 py-1">Instrument</th>
                    {Array.from({ length: OBS }, (_, j) => (
                      <th key={j} className="border px-2 py-1">Obs {j + 1}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {productParams.map((p, i) => (
                    <tr key={i} className="border-b">
                      <td className="border px-1 py-0.5 text-center text-muted-foreground">{p.seqNo}</td>
                      {(['productCharacteristic', 'productSpecification', 'toleranceUpperMm', 'toleranceLowerMm', 'instrument'] as const).map((f) => (
                        <td key={f} className="border px-1 py-0.5">
                          <Input
                            value={(p as any)[f]}
                            onChange={(e) => updateProductParam(i, f, e.target.value)}
                            className={`h-6 text-xs border-0 shadow-none px-1 ${f === 'productCharacteristic' ? 'w-48' : f === 'toleranceUpperMm' || f === 'toleranceLowerMm' ? 'w-20' : 'w-32'}`}
                          />
                        </td>
                      ))}
                      {Array.from({ length: OBS }, (_, j) => {
                        const verdict = judge(p.observations[j], p.toleranceUpperMm, p.toleranceLowerMm)
                        return (
                          <td key={j} className={`border px-1 py-0.5 ${verdict === 'OK' ? 'bg-green-50' : verdict === 'NG' ? 'bg-red-100' : ''}`}>
                            <Input
                              value={p.observations[j]}
                              onChange={(e) => updateObservation(i, j, e.target.value)}
                              className={`h-6 w-14 border-0 bg-transparent px-1 text-xs shadow-none ${verdict === 'NG' ? 'font-bold text-red-700' : verdict === 'OK' ? 'text-green-800' : ''}`}
                            />
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <Button variant="outline" size="sm" className="mt-2" onClick={() => setProductParams((p) => [...p, { ...EMPTY_PRODUCT_PARAM, seqNo: p.length + 1, observations: Array(OBS).fill('') }])}>
                + Add Row
              </Button>
            </div>
          </TabsContent>
        </Tabs>

        <div className="flex justify-end gap-2 pt-4 border-t mt-4">
          <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button onClick={() => createMutation.mutate()} disabled={createMutation.isPending}>
            {createMutation.isPending ? 'Saving...' : 'Create'}
          </Button>
        </div>
      </Modal>

      {/* View / Approval Modal */}
      <Modal open={!!viewItem} onOpenChange={(o) => !o && setViewItem(null)} title={`Setting Approval: ${viewItem?.approvalNo}`} size="lg">
        {viewItem && (
          <div className="space-y-4">
            {/* Status + Actions */}
            <div className="flex items-center justify-between">
              <span className={['text-sm px-3 py-1 rounded-full font-medium', STATUS_COLORS[viewItem.status] ?? ''].join(' ')}>
                {STATUS_LABELS[viewItem.status]}
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => printReport(viewItem)}>
                  <Printer className="mr-1 h-3 w-3" />Print F-QA-11
                </Button>
                {viewItem.status === 'PENDING' && (
                  <Button size="sm" onClick={() => inspectorApproveMutation.mutate(viewItem.id)} disabled={inspectorApproveMutation.isPending}>
                    <CheckCircle className="mr-1 h-3 w-3" />Inspector Approve
                  </Button>
                )}
                {viewItem.status === 'INSPECTOR_APPROVED' && (
                  <Button size="sm" onClick={() => qualityApproveMutation.mutate(viewItem.id)} disabled={qualityApproveMutation.isPending}>
                    <ClipboardCheck className="mr-1 h-3 w-3" />Quality Approve
                  </Button>
                )}
                {(viewItem.status === 'PENDING' || viewItem.status === 'INSPECTOR_APPROVED') && (
                  <Button size="sm" variant="destructive" onClick={() => { setRejectTarget(viewItem.id); setRejectOpen(true) }}>
                    <XCircle className="mr-1 h-3 w-3" />Reject
                  </Button>
                )}
              </div>
            </div>

            <Tabs defaultValue="header">
              <TabsList>
                <TabsTrigger value="header">Header</TabsTrigger>
                <TabsTrigger value="machine">Machine Settings ({viewItem.machineParams?.length ?? 0})</TabsTrigger>
                <TabsTrigger value="product">Product Chars ({viewItem.productParams?.length ?? 0})</TabsTrigger>
              </TabsList>

              <TabsContent value="header">
                <div className="grid grid-cols-2 gap-2 text-sm mt-3">
                  {[
                    ['Item Code', viewItem.itemCode], ['Item Name', viewItem.itemName],
                    ['Part No', viewItem.partNo], ['Material', viewItem.material],
                    ['Heat No', viewItem.heatNo], ['Lot No', viewItem.lotNo],
                    ['Date', viewItem.date?.split('T')[0]],
                    ['Inspector Approved', viewItem.inspectorApprovedAt ? formatDateTime(viewItem.inspectorApprovedAt) : '-'],
                    ['Inspector Approved By', viewItem.inspectorApprovedAt ? viewItem.inspectorName || 'Not recorded' : '-'],
                    ['Quality Approved', viewItem.qualityApprovedAt ? formatDateTime(viewItem.qualityApprovedAt) : '-'],
                    ['Quality Approved By', viewItem.qualityApprovedAt ? viewItem.qualityName || 'Not recorded' : '-'],
                    ...(viewItem.status === 'REJECTED' ? [
                      ['Rejected By', `${viewItem.rejectedByName || 'Not recorded'}${viewItem.rejectedAt ? ` · ${formatDateTime(viewItem.rejectedAt)}` : ''}`],
                      ['Rejection Reason', viewItem.rejectionReason || '-'],
                    ] : []),
                  ].map(([lbl, val]) => (
                    <div key={lbl as string}>
                      <p className="text-muted-foreground text-xs">{lbl}</p>
                      <p className="font-medium">{val || '-'}</p>
                    </div>
                  ))}
                  {viewItem.remarks && (
                    <div className="col-span-2">
                      <p className="text-muted-foreground text-xs">Remarks</p>
                      <p>{viewItem.remarks}</p>
                    </div>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="machine">
                <div className="overflow-x-auto mt-3">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-muted">
                        <th className="border px-2 py-1">Seq</th>
                        <th className="border px-2 py-1">Tooling</th>
                        <th className="border px-2 py-1">RPM</th>
                        <th className="border px-2 py-1">Feed</th>
                        <th className="border px-2 py-1">Coolant</th>
                        <th className="border px-2 py-1">Check Pressure</th>
                        <th className="border px-2 py-1">Remarks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(viewItem.machineParams ?? []).map((p: any) => (
                        <tr key={p.seqNo} className="border-b">
                          <td className="border px-2 py-1 text-center">{p.seqNo}</td>
                          <td className="border px-2 py-1">{p.tooling || '-'}</td>
                          <td className="border px-2 py-1">{p.rpm || '-'}</td>
                          <td className="border px-2 py-1">{p.feed || '-'}</td>
                          <td className="border px-2 py-1">{p.coolantRatio || '-'}</td>
                          <td className="border px-2 py-1">{p.checkPressure || '-'}</td>
                          <td className="border px-2 py-1">{p.remarks || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </TabsContent>

              <TabsContent value="product">
                <div className="overflow-x-auto mt-3">
                  <table className="text-xs border-collapse min-w-max">
                    <thead>
                      <tr className="bg-muted">
                        <th className="border px-2 py-1">Seq</th>
                        <th className="border px-2 py-1">Characteristic</th>
                        <th className="border px-2 py-1">Specification</th>
                        <th className="border px-2 py-1">Upper limit</th>
                        <th className="border px-2 py-1">Lower limit</th>
                        <th className="border px-2 py-1">Instrument</th>
                        {Array.from({ length: OBS }, (_, j) => (
                          <th key={j} className="border px-2 py-1">#{j + 1}</th>
                        ))}
                        <th className="border px-2 py-1">Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(viewItem.productParams ?? []).map((p: any) => {
                        // OK / NG verdicts are computed by the API (observationResults, result).
                        const obs: (number | null)[] = p.observations ?? []
                        const verdicts: ('OK' | 'NG' | null)[] = p.observationResults ?? []
                        const result: 'OK' | 'NG' | null = p.result ?? null
                        return (
                          <tr key={p.seqNo} className="border-b">
                            <td className="border px-2 py-1 text-center">{p.seqNo}</td>
                            <td className="border px-2 py-1">{p.productCharacteristic || '-'}</td>
                            <td className="border px-2 py-1">{p.productSpecification || '-'}</td>
                            <td className="border px-2 py-1">{p.toleranceUpperMm ?? '-'}</td>
                            <td className="border px-2 py-1">{p.toleranceLowerMm ?? '-'}</td>
                            <td className="border px-2 py-1">{p.instrument || '-'}</td>
                            {Array.from({ length: OBS }, (_, j) => {
                              const v = obs[j]
                              const isNG = verdicts[j] === 'NG'
                              return (
                                <td key={j} className={['border px-2 py-1 text-center', isNG ? 'bg-red-100 text-red-700 font-bold' : ''].join(' ')}>
                                  {v ?? '-'}
                                </td>
                              )
                            })}
                            <td className={['border px-2 py-1 text-center font-bold', result === 'OK' ? 'text-green-600' : result === 'NG' ? 'text-red-600' : 'text-muted-foreground'].join(' ')}>
                              {result ?? '-'}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </TabsContent>
            </Tabs>
          </div>
        )}
      </Modal>

      {/* Reject Dialog */}
      <Modal open={rejectOpen} onOpenChange={(o) => !o && setRejectOpen(false)} title="Reject Setting Approval">
        <div className="space-y-3">
          <Label>Rejection Reason</Label>
          <Input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Enter reason..." />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRejectOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={() => rejectTarget && rejectMutation.mutate({ id: rejectTarget, reason: rejectReason })} disabled={!rejectReason || rejectMutation.isPending}>
              Reject
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
