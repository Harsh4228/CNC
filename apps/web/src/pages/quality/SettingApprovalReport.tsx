import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, CheckCircle, XCircle, ClipboardCheck } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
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

const EMPTY_MACHINE_PARAM = { seqNo: 1, tooling: '', rpm: '', feed: '', coolantRatio: '', checkPressure: '', remarks: '' }
const EMPTY_PRODUCT_PARAM = { seqNo: 1, productCharacteristic: '', productSpecification: '', toleranceUpperMm: '', toleranceLowerMm: '', instrument: '', observations: Array(8).fill('') }

function defaultMachineParams(n = 5) {
  return Array.from({ length: n }, (_, i) => ({ ...EMPTY_MACHINE_PARAM, seqNo: i + 1 }))
}
function defaultProductParams(n = 5) {
  return Array.from({ length: n }, (_, i) => ({ ...EMPTY_PRODUCT_PARAM, seqNo: i + 1 }))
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
  inspectorApprovedAt?: string; qualityApprovedAt?: string
  machineParams: any[]; productParams: any[]
}

export default function SettingApprovalReport() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [viewItem, setViewItem] = useState<SADetail | null>(null)
  const [activeTab, setActiveTab] = useState('header')
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [rejectTarget, setRejectTarget] = useState<string | null>(null)

  // Form state
  const [form, setForm] = useState({
    itemCode: '', itemName: '', partNo: '', material: '', heatNo: '', lotNo: '',
    remarks: '', date: new Date().toISOString().split('T')[0],
  })
  const [machineParams, setMachineParams] = useState(defaultMachineParams())
  const [productParams, setProductParams] = useState(defaultProductParams())

  const { data, isLoading } = useQuery({
    queryKey: ['setting-approvals', page, statusFilter],
    queryFn: () => qualityApi.getSettingApprovals({ page, pageSize: 20, ...(statusFilter && { status: statusFilter }) }),
  })

  const openDetailMutation = useMutation({
    mutationFn: (id: string) => qualityApi.getSettingApproval(id),
    onSuccess: (d) => { setViewItem(d); setActiveTab('header') },
  })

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
    onSuccess: () => {
      toast({ title: 'Setting Approval created' })
      qc.invalidateQueries({ queryKey: ['setting-approvals'] })
      setCreateOpen(false)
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
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />New Setting Approval
          </Button>
        }
      />

      {/* Filters */}
      <div className="flex gap-3">
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-44">
            <SelectValue placeholder="All Statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">All Statuses</SelectItem>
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
                    <th className="border px-2 py-1">Coolant %</th>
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
                            className="h-6 text-xs border-0 shadow-none px-1"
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
            <div className="overflow-x-auto">
              <table className="text-xs border-collapse min-w-max">
                <thead>
                  <tr className="bg-muted">
                    <th className="border px-2 py-1">Seq</th>
                    <th className="border px-2 py-1">Characteristic</th>
                    <th className="border px-2 py-1">Specification</th>
                    <th className="border px-2 py-1">Tol. Upper</th>
                    <th className="border px-2 py-1">Tol. Lower</th>
                    <th className="border px-2 py-1">Instrument</th>
                    {Array.from({ length: 8 }, (_, j) => (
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
                            className="h-6 text-xs border-0 shadow-none px-1 w-24"
                          />
                        </td>
                      ))}
                      {Array.from({ length: 8 }, (_, j) => (
                        <td key={j} className="border px-1 py-0.5">
                          <Input
                            value={p.observations[j]}
                            onChange={(e) => updateObservation(i, j, e.target.value)}
                            className="h-6 text-xs border-0 shadow-none px-1 w-14"
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <Button variant="outline" size="sm" className="mt-2" onClick={() => setProductParams((p) => [...p, { ...EMPTY_PRODUCT_PARAM, seqNo: p.length + 1, observations: Array(8).fill('') }])}>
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
                    ['Quality Approved', viewItem.qualityApprovedAt ? formatDateTime(viewItem.qualityApprovedAt) : '-'],
                    ['Rejection Reason', viewItem.rejectionReason || '-'],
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
                        <th className="border px-2 py-1">Coolant %</th>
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
                        <th className="border px-2 py-1">Tol +</th>
                        <th className="border px-2 py-1">Tol -</th>
                        <th className="border px-2 py-1">Instrument</th>
                        {Array.from({ length: 8 }, (_, j) => (
                          <th key={j} className="border px-2 py-1">#{j + 1}</th>
                        ))}
                        <th className="border px-2 py-1">Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(viewItem.productParams ?? []).map((p: any) => {
                        const obs: (number | null)[] = p.observations ?? []
                        const tolUpper = p.toleranceUpperMm != null ? Number(p.toleranceUpperMm) : null
                        const tolLower = p.toleranceLowerMm != null ? Number(p.toleranceLowerMm) : null
                        const allOk = obs.filter(Boolean).every((v) => {
                          if (v == null) return true
                          if (tolUpper != null && v > tolUpper) return false
                          if (tolLower != null && v < tolLower) return false
                          return true
                        })
                        return (
                          <tr key={p.seqNo} className="border-b">
                            <td className="border px-2 py-1 text-center">{p.seqNo}</td>
                            <td className="border px-2 py-1">{p.productCharacteristic || '-'}</td>
                            <td className="border px-2 py-1">{p.productSpecification || '-'}</td>
                            <td className="border px-2 py-1">{p.toleranceUpperMm ?? '-'}</td>
                            <td className="border px-2 py-1">{p.toleranceLowerMm ?? '-'}</td>
                            <td className="border px-2 py-1">{p.instrument || '-'}</td>
                            {Array.from({ length: 8 }, (_, j) => {
                              const v = obs[j]
                              const isNG = v != null && ((tolUpper != null && v > tolUpper) || (tolLower != null && v < tolLower))
                              return (
                                <td key={j} className={['border px-2 py-1 text-center', isNG ? 'bg-red-100 text-red-700 font-bold' : ''].join(' ')}>
                                  {v ?? '-'}
                                </td>
                              )
                            })}
                            <td className={['border px-2 py-1 text-center font-bold', obs.filter(Boolean).length > 0 ? (allOk ? 'text-green-600' : 'text-red-600') : 'text-muted-foreground'].join(' ')}>
                              {obs.filter(Boolean).length > 0 ? (allOk ? 'OK' : 'NG') : '-'}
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
