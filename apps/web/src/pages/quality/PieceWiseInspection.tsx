import { useEffect, useState } from 'react'
import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { JobCardCombobox } from '@/components/shared/JobCardCombobox'

const STATUS_COLORS: Record<string, string> = {
  PENDING: 'bg-yellow-100 text-yellow-800',
  APPROVED: 'bg-green-100 text-green-800',
  REJECTED: 'bg-red-100 text-red-800',
  CONDITIONAL: 'bg-orange-100 text-orange-800',
}

const INSPECTION_TYPES = ['FIRST_PIECE', 'PATROL', 'FINAL', 'INCOMING']

type InspectionItem = {
  id: string; inspectionNo: string; jcNo?: string; inspectionType: string
  status: string; inspectedAt?: string; inspectorName?: string
  itemCode?: string; itemName?: string
}

const EMPTY_PARAM = {
  parameterName: '',
  nominalValue: '',
  tolerancePlus: '',
  toleranceMinus: '',
  notes: '',
  readings: Array.from({ length: 10 }, (_, i) => ({ pieceNo: i + 1, actualValue: '' })),
}

export default function PieceWiseInspection() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [typeFilter, setTypeFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [createOpen, setCreateOpen] = useState(false)
  const [viewItem, setViewItem] = useState<any>(null)

  // Create form state
  const [jobCardId, setJobCardId] = useState('')
  const [inspectionType, setInspectionType] = useState('PATROL')
  const [inspectedAt, setInspectedAt] = useState(new Date().toISOString().slice(0, 16))
  const [notes, setNotes] = useState('')
  const [parameters, setParameters] = useState([{ ...EMPTY_PARAM }])

  const { data, isLoading } = useQuery({
    queryKey: ['inspections', page, typeFilter, statusFilter],
    queryFn: () => qualityApi.getInspections({
      page, pageSize: 20,
      ...(typeFilter !== 'all' && { type: typeFilter }),
      ...(statusFilter !== 'all' && { status: statusFilter }),
    }),
  })

  const openMutation = useMutation({
    mutationFn: (id: string) => qualityApi.getInspection(id),
    onSuccess: (d) => setViewItem(d),
  })

  // Readings are nested under their parameter; OK/NG is decided by the API on save.
  const toPayload = (list: typeof parameters) => list.map((p) => ({
    parameterName: p.parameterName,
    nominalValue: p.nominalValue,
    tolerancePlus: p.tolerancePlus,
    toleranceMinus: p.toleranceMinus,
    notes: p.notes,
    readings: p.readings.filter((r) => r.actualValue !== '').map((r) => ({ pieceNo: r.pieceNo, actualValue: r.actualValue })),
  }))

  // Live in-tolerance highlighting while typing: debounced call to the server-side evaluator.
  const [evalParams, setEvalParams] = useState<ReturnType<typeof toPayload> | null>(null)
  useEffect(() => {
    if (!createOpen) return
    const t = setTimeout(() => setEvalParams(toPayload(parameters)), 300)
    return () => clearTimeout(t)
  }, [parameters, createOpen])
  const { data: evaluation } = useQuery({
    queryKey: ['inspection-evaluate', evalParams],
    queryFn: () => qualityApi.evaluateInspection({ parameters: evalParams }),
    enabled: createOpen && !!evalParams?.some((p) => p.readings.length > 0),
    placeholderData: keepPreviousData,
    retry: false,
  })
  const readingResult = (pi: number, pieceNo: number): 'OK' | 'NG' | null =>
    evaluation?.parameters?.[pi]?.readings?.find((r: any) => r.pieceNo === pieceNo)?.result ?? null

  const createMutation = useMutation({
    mutationFn: () => qualityApi.createInspection({
      jobCardId,
      inspectionType,
      inspectedAt,
      notes,
      parameters: toPayload(parameters.filter((p) => p.parameterName.trim() !== '')),
    }),
    onSuccess: () => {
      toast({ title: 'Inspection created' })
      qc.invalidateQueries({ queryKey: ['inspections'] })
      setCreateOpen(false)
      setParameters([{ ...EMPTY_PARAM }])
      setNotes('')
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const approveMutation = useMutation({
    mutationFn: (id: string) => qualityApi.submitInspection(id, { status: 'APPROVED' }),
    onSuccess: (d) => { toast({ title: 'Approved' }); qc.invalidateQueries({ queryKey: ['inspections'] }); setViewItem(d) },
  })
  const rejectMutation = useMutation({
    mutationFn: (id: string) => qualityApi.submitInspection(id, { status: 'REJECTED' }),
    onSuccess: (d) => { toast({ title: 'Rejected' }); qc.invalidateQueries({ queryKey: ['inspections'] }); setViewItem(d) },
  })

  function updateParam(idx: number, field: string, val: string) {
    setParameters((prev) => prev.map((p, i) => i === idx ? { ...p, [field]: val } : p))
  }
  function updateReading(paramIdx: number, pieceIdx: number, val: string) {
    setParameters((prev) => prev.map((p, i) => {
      if (i !== paramIdx) return p
      const readings = p.readings.map((r, j) => j === pieceIdx ? { ...r, actualValue: val } : r)
      return { ...p, readings }
    }))
  }

  const columns: ColumnDef<InspectionItem>[] = [
    {
      accessorKey: 'inspectionNo',
      header: 'Insp. No',
      cell: ({ getValue }) => <span className="font-mono font-bold text-sm">{getValue() as string}</span>,
    },
    { accessorKey: 'jcNo', header: 'JC No', cell: ({ getValue }) => <span className="font-mono text-xs">{(getValue() as string) || '-'}</span> },
    { accessorKey: 'itemCode', header: 'Item' },
    {
      accessorKey: 'inspectionType',
      header: 'Type',
      cell: ({ getValue }) => <Badge variant="outline" className="text-xs">{getValue() as string}</Badge>,
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => {
        const s = getValue() as string
        return <span className={['text-xs px-2 py-0.5 rounded-full font-medium', STATUS_COLORS[s] ?? ''].join(' ')}>{s}</span>
      },
    },
    {
      accessorKey: 'inspectedAt',
      header: 'Date',
      cell: ({ getValue }) => <span className="text-xs font-mono">{getValue() ? formatDateTime(getValue() as string) : '-'}</span>,
    },
    { accessorKey: 'inspectorName', header: 'Inspector' },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button variant="ghost" size="sm" onClick={() => openMutation.mutate(row.original.id)}>
          <Eye className="h-3 w-3" />
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Piece-Wise Inspection"
        description="Multi-piece dimensional inspection records — Form F-QA-13"
        breadcrumbs={[{ label: 'Quality' }, { label: 'Piece-Wise Inspection' }]}
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />New Inspection
          </Button>
        }
      />

      <div className="flex gap-3 flex-wrap">
        <Select value={typeFilter} onValueChange={(v) => { setTypeFilter(v); setPage(1) }}>
          <SelectTrigger className="w-36">
            <SelectValue placeholder="All Types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Types</SelectItem>
            {INSPECTION_TYPES.map((t) => (
              <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1) }}>
          <SelectTrigger className="w-36">
            <SelectValue placeholder="All Statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            <SelectItem value="PENDING">Pending</SelectItem>
            <SelectItem value="APPROVED">Approved</SelectItem>
            <SelectItem value="REJECTED">Rejected</SelectItem>
            <SelectItem value="CONDITIONAL">Conditional</SelectItem>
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
      <Modal open={createOpen} onOpenChange={setCreateOpen} title="New Piece-Wise Inspection" size="lg">
        <Tabs defaultValue="header" className="space-y-4">
          <TabsList>
            <TabsTrigger value="header">Inspection Header</TabsTrigger>
            <TabsTrigger value="readings">Parameters & Readings</TabsTrigger>
          </TabsList>

          <TabsContent value="header" className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1 col-span-2">
                <Label>Job Card</Label>
                <JobCardCombobox value={jobCardId} onChange={setJobCardId} />
              </div>
              <div className="space-y-1">
                <Label>Inspection Type</Label>
                <Select value={inspectionType} onValueChange={setInspectionType}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {INSPECTION_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>{t.replace(/_/g, ' ')}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Inspected At</Label>
                <Input type="datetime-local" value={inspectedAt} onChange={(e) => setInspectedAt(e.target.value)} />
              </div>
              <div className="space-y-1 col-span-2">
                <Label>Notes</Label>
                <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Overall inspection notes..." />
              </div>
            </div>
          </TabsContent>

          <TabsContent value="readings">
            <div className="space-y-4">
              {parameters.map((param, pi) => (
                <div key={pi} className="border rounded-lg p-3 space-y-2">
                  <div className="grid grid-cols-5 gap-2 text-sm">
                    <div className="col-span-2 space-y-1">
                      <Label className="text-xs">Parameter Name</Label>
                      <Input value={param.parameterName} onChange={(e) => updateParam(pi, 'parameterName', e.target.value)} placeholder="e.g. OD, Length..." className="h-7 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Nominal</Label>
                      <Input value={param.nominalValue} onChange={(e) => updateParam(pi, 'nominalValue', e.target.value)} type="number" className="h-7 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Tol +</Label>
                      <Input value={param.tolerancePlus} onChange={(e) => updateParam(pi, 'tolerancePlus', e.target.value)} type="number" className="h-7 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Tol -</Label>
                      <Input value={param.toleranceMinus} onChange={(e) => updateParam(pi, 'toleranceMinus', e.target.value)} type="number" className="h-7 text-xs" />
                    </div>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground mb-1">Readings (Piece 1-10):</p>
                    <div className="grid grid-cols-10 gap-1">
                      {param.readings.map((r, ri) => {
                        const isNG = r.actualValue !== '' && readingResult(pi, r.pieceNo) === 'NG'
                        return (
                          <div key={ri} className="space-y-0.5">
                            <p className="text-xs text-center text-muted-foreground">P{r.pieceNo}</p>
                            <Input
                              value={r.actualValue}
                              onChange={(e) => updateReading(pi, ri, e.target.value)}
                              type="number"
                              className={['h-7 text-xs text-center px-1', isNG ? 'border-red-500 bg-red-50' : ''].join(' ')}
                            />
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              ))}
              <Button variant="outline" size="sm" onClick={() => setParameters((p) => [...p, { ...EMPTY_PARAM }])}>
                + Add Parameter
              </Button>
            </div>
          </TabsContent>
        </Tabs>

        <div className="flex justify-end gap-2 pt-4 border-t mt-4">
          <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button onClick={() => createMutation.mutate()} disabled={createMutation.isPending || !jobCardId}>
            {createMutation.isPending ? 'Saving...' : 'Create Inspection'}
          </Button>
        </div>
      </Modal>

      {/* View Modal */}
      <Modal open={!!viewItem} onOpenChange={(o) => !o && setViewItem(null)} title={`Inspection: ${viewItem?.inspectionNo}`} size="lg">
        {viewItem && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className={['text-sm px-3 py-1 rounded-full font-medium', STATUS_COLORS[viewItem.status] ?? ''].join(' ')}>
                {viewItem.status}
              </span>
              {viewItem.status === 'PENDING' && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => approveMutation.mutate(viewItem.id)} disabled={approveMutation.isPending}>
                    Approve
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => rejectMutation.mutate(viewItem.id)} disabled={rejectMutation.isPending}>
                    Reject
                  </Button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2 text-sm">
              <div><p className="text-muted-foreground text-xs">Inspection No</p><p className="font-mono font-bold">{viewItem.inspectionNo}</p></div>
              <div><p className="text-muted-foreground text-xs">Type</p><p>{viewItem.inspectionType}</p></div>
              <div><p className="text-muted-foreground text-xs">Inspected At</p><p>{viewItem.inspectedAt ? formatDateTime(viewItem.inspectedAt) : '-'}</p></div>
              <div><p className="text-muted-foreground text-xs">Notes</p><p>{viewItem.notes || '-'}</p></div>
            </div>

            {(viewItem.parameters ?? []).length > 0 && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-sm font-medium">Parameters & Readings</p>
                  {viewItem.summary?.evaluatedReadings > 0 && (
                    <p className="text-xs text-muted-foreground">
                      OK {viewItem.summary.okCount} · NG {viewItem.summary.ngCount} · Pass rate {viewItem.summary.passRate}%
                    </p>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="text-xs border-collapse min-w-max">
                    <thead>
                      <tr className="bg-muted">
                        <th className="border px-2 py-1">Parameter</th>
                        <th className="border px-2 py-1">Nominal</th>
                        <th className="border px-2 py-1">Tol +</th>
                        <th className="border px-2 py-1">Tol -</th>
                        <th className="border px-2 py-1">Actual</th>
                        <th className="border px-2 py-1">Result</th>
                        <th className="border px-2 py-1">Piece / Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(viewItem.parameters ?? []).map((p: any) => (
                        <tr key={p.id} className="border-b">
                          <td className="border px-2 py-1 font-medium">{p.parameterName}</td>
                          <td className="border px-2 py-1 text-center">{p.nominalValue ?? '-'}</td>
                          <td className="border px-2 py-1 text-center">{p.tolerancePlus ?? '-'}</td>
                          <td className="border px-2 py-1 text-center">{p.toleranceMinus ?? '-'}</td>
                          <td className="border px-2 py-1 text-center">{p.actualValue ?? '-'}</td>
                          <td className={['border px-2 py-1 text-center font-bold', p.result === 'OK' ? 'text-green-600' : p.result === 'NG' ? 'text-red-600' : ''].join(' ')}>
                            {p.result ?? '-'}
                          </td>
                          <td className="border px-2 py-1">{p.notes || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
