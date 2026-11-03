import { useTableQuery } from '@/hooks/useTableQuery'
/**
 * Setting Approval Report (F-QA-11): first-off / setting approval before production.
 * A new report is filled from the item's routing step — tooling, RPM, feed and coolant become the machine
 * settings, the dimensions linked to the step (with their computed limits and instrument) the product
 * characteristics. The setter records the observations; OK / NG is judged against the limits.
 * Opened prefilled with ?routingOperationId= (item Routing tab) or ?jobCardId= (job card).
 */
import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, CheckCircle, XCircle, ClipboardCheck, Printer } from 'lucide-react'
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

const OBS = 8
const ALL_STATUSES = 'all'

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
  const tableQuery = useTableQuery('pages-quality-setting-approval-report')


  const qc = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const [statusFilter, setStatusFilter] = useState('')
  const [viewItem, setViewItem] = useState<SADetail | null>(null)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [rejectTarget, setRejectTarget] = useState<string | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['setting-approvals', statusFilter, ...tableQuery.queryKey],
    queryFn: () => qualityApi.getSettingApprovals({ ...(statusFilter && { status: statusFilter }), ...tableQuery.params }),
  })

  const openDetailMutation = useMutation({
    mutationFn: (id: string) => qualityApi.getSettingApproval(id),
    onSuccess: (d) => setViewItem(d),
  })

  // The new-report page sends us back here with the saved report to show (as the popup did after saving)
  // and the old prefill links (?routingOperationId= / ?jobCardId=) are forwarded to the new-report page.
  useEffect(() => {
    const openId = (location.state as { openId?: string } | null)?.openId ?? searchParams.get('open')
    if (openId) {
      openDetailMutation.mutate(openId)
      navigate(location.pathname, { replace: true, state: null })
      return
    }
    const qs = searchParams.toString()
    if (qs && (searchParams.get('routingOperationId') || searchParams.get('jobCardId'))) {
      navigate(`/quality/setting-approval/new?${qs}`, { replace: true })
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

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
      cell: ({ row }) => <span>{row.original.machineCode || row.original.machineName || '-'}</span>, accessorFn: (record) => [record?.machineCode, record?.machineName].filter(value => value !== null && value !== undefined).join(' ')},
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
      }, meta: { filterType: 'select' }},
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

  return (
    <div className="space-y-6">
      <PageHeader
        title="Setting Approval Report"
        description="First-off and setting approval workflow — Form F-QA-11"
        breadcrumbs={[{ label: 'Quality' }, { label: 'Setting Approval' }]}
        actions={
          <Button onClick={() => navigate('/quality/setting-approval/new')}>
            <Plus className="mr-2 h-4 w-4" />New Setting Approval
          </Button>
        }
      />

      {/* Filters */}
      <div className="flex gap-3">
        <Select value={statusFilter || ALL_STATUSES} onValueChange={v => { setStatusFilter(v === ALL_STATUSES ? '' : v); tableQuery.resetPage() }}>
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

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<SAListItem>(params => qualityApi.getSettingApprovals({ ...(statusFilter && { status: statusFilter }), ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
      />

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
                  <DataTable<NonNullable<NonNullable<typeof viewItem>['machineParams']>[number], unknown> tableId="pages-quality-setting-approval-report-detail-viewitem-machineparams" data={(viewItem.machineParams ?? []) ?? []} columns={[
                      {
                          id: 'seqNo', header: "Seq", accessorFn: (p, index) => p?.seqNo, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              return <div className="border px-2 py-1 text-center">{p.seqNo}</div>;
                          }
                      },
                      {
                          id: 'tooling', header: "Tooling", accessorFn: (p, index) => p?.tooling, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              return <div className="border px-2 py-1">{p.tooling || '-'}</div>;
                          }
                      },
                      {
                          id: 'rpm', header: "RPM", accessorFn: (p, index) => p?.rpm, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              return <div className="border px-2 py-1">{p.rpm || '-'}</div>;
                          }
                      },
                      {
                          id: 'feed', header: "Feed", accessorFn: (p, index) => p?.feed, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              return <div className="border px-2 py-1">{p.feed || '-'}</div>;
                          }
                      },
                      {
                          id: 'coolantRatio', header: "Coolant", accessorFn: (p, index) => p?.coolantRatio, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              return <div className="border px-2 py-1">{p.coolantRatio || '-'}</div>;
                          }
                      },
                      {
                          id: 'checkPressure', header: "Check Pressure", accessorFn: (p, index) => p?.checkPressure, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              return <div className="border px-2 py-1">{p.checkPressure || '-'}</div>;
                          }
                      },
                      {
                          id: 'remarks', header: "Remarks", accessorFn: (p, index) => p?.remarks, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              return <div className="border px-2 py-1">{p.remarks || '-'}</div>;
                          }
                      }
                  ]} />
                </div>
              </TabsContent>

              <TabsContent value="product">
                <div className="overflow-x-auto mt-3">
                  <DataTable<NonNullable<NonNullable<typeof viewItem>['productParams']>[number], unknown> tableId="pages-quality-setting-approval-report-detail-viewitem-productparams" data={(viewItem.productParams ?? []) ?? []} columns={[
                      {
                          id: 'seqNo', header: "Seq", accessorFn: (p, index) => p?.seqNo, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              return <div className="border px-2 py-1 text-center">{p.seqNo}</div>;
                          }
                      },
                      {
                          id: 'productCharacteristic', header: "Characteristic", accessorFn: (p, index) => p?.productCharacteristic, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              return <div className="border px-2 py-1">{p.productCharacteristic || '-'}</div>;
                          }
                      },
                      {
                          id: 'productSpecification', header: "Specification", accessorFn: (p, index) => p?.productSpecification, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              return <div className="border px-2 py-1">{p.productSpecification || '-'}</div>;
                          }
                      },
                      {
                          id: 'toleranceUpperMm', header: "Upper limit", accessorFn: (p, index) => p?.toleranceUpperMm, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              return <div className="border px-2 py-1">{p.toleranceUpperMm ?? '-'}</div>;
                          }, meta: { filterType: 'number' }
                      },
                      {
                          id: 'toleranceLowerMm', header: "Lower limit", accessorFn: (p, index) => p?.toleranceLowerMm, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              return <div className="border px-2 py-1">{p.toleranceLowerMm ?? '-'}</div>;
                          }, meta: { filterType: 'number' }
                      },
                      {
                          id: 'instrument', header: "Instrument", accessorFn: (p, index) => p?.instrument, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              return <div className="border px-2 py-1">{p.instrument || '-'}</div>;
                          }
                      },
                      {
                          id: 'column6', header: "Result", accessorFn: (p, index) => { const result: 'OK' | 'NG' | null = p?.result ?? null; return result; }, cell: ({ row: tableRow }) => {
                              const p = tableRow.original;
                              const result: 'OK' | 'NG' | null = p.result ?? null;
                              return <div className={['border px-2 py-1 text-center font-bold', result === 'OK' ? 'text-green-600' : result === 'NG' ? 'text-red-600' : 'text-muted-foreground'].join(' ')}>{result ?? '-'}</div>;
                          }
                      }
                  ]} />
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
