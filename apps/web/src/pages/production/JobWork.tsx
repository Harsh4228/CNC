// Production → Job work. "Challans": the delivery challan of every send to a vendor (made automatically when pieces
// are sent from the batch board), what came back, and a warning when goods near the 1-year limit (after it they
// count as supplied under GST s.143). "ITC-04": goods sent (table 4) and received back (table 5A) in a period, for the
// return — export each table to CSV.
import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, FileText, Pencil } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { useTableQuery } from '@/hooks/useTableQuery'
import { usePermissions } from '@/hooks/usePermissions'
import { productionApi } from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/utils'
import { serverMessage } from '@/lib/gstNotes'
import { OpeningChallanDialog, ReceiveChallanDialog } from '@/components/production/OpeningChallanDialogs'
import { EwayBillButton } from '@/components/dispatch/EwayBillButton'

interface Challan {
  id: string; challanNo: string; challanDate: string; vendorName: string; vendorGstin: string | null; itemCode: string; itemName: string
  process: string | null; hsnCode: string | null; unit: string; qtySent: string; qtyReceived: string; qtyRejected: string; atVendor: number
  valuePerPiece: string; taxPct: string; value: number; status: string; woNo: string | null; vehicleNo: string | null; notes: string | null
  woId?: string | null; setup?: string | null; lotNos?: string | null
  daysOut: number | null; nearLimit: boolean; pastLimit: boolean
  /** null = typed in by hand (opening balance) */
  taskId: string | null
}

export default function JobWork() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Job Work"
        description="Delivery challans of pieces sent to vendors for outside processes, what came back, and the ITC-04 return"
        breadcrumbs={[{ label: 'Production' }, { label: 'Job Work' }]}
      />
      <Tabs defaultValue="challans">
        <TabsList>
          <TabsTrigger value="challans">Challans</TabsTrigger>
          <TabsTrigger value="itc04">ITC-04</TabsTrigger>
        </TabsList>
        <TabsContent value="challans" className="mt-4"><ChallanList /></TabsContent>
        <TabsContent value="itc04" className="mt-4"><Itc04 /></TabsContent>
      </Tabs>
    </div>
  )
}

function ChallanList() {
  const del = usePermanentDelete('job-work-challans', { document: true })
  const navigate = useNavigate()
  const { canEdit } = usePermissions()
  const editable = canEdit('production')
  const tableQuery = useTableQuery('production-job-work')
  const [editing, setEditing] = useState<Challan | null>(null)
  const [adding, setAdding] = useState(false)
  const [receiving, setReceiving] = useState<Challan | null>(null)
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['job-work', ...tableQuery.queryKey],
    queryFn: () => productionApi.getJobWorkChallans({ ...tableQuery.params }),
  })
  const s = data?.summary as { open: number; nearLimit: number; pastLimit: number } | undefined

  const columns: ColumnDef<Challan>[] = [
    { accessorKey: 'challanNo', header: 'Challan', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'challanDate', header: 'Date', cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' } },
    { accessorKey: 'vendorName', header: 'Vendor' },
    // Which batch, which setup went out, and the stock lot it came from
    { id: 'batch', header: 'Batch · setup', accessorFn: r => `${r.woNo ?? ''} ${r.setup ?? ''}`, cell: ({ row }) => row.original.woNo
      ? <span><Link to={`/production/work-orders/${row.original.woId}`} className="font-mono text-xs font-semibold text-primary hover:underline">{row.original.woNo}</Link>
          {row.original.setup && <span className="block text-xs">{row.original.setup}</span>}</span>
      : <span className="text-xs text-muted-foreground">Typed in (no batch)</span> },
    { id: 'lot', header: 'Lot', accessorFn: r => r.lotNos ?? '', cell: ({ row }) => <span className="font-mono text-xs">{row.original.lotNos ?? '—'}</span> },
    { id: 'item', header: 'Item', accessorFn: r => `${r.itemCode} ${r.itemName}`, cell: ({ row }) => <span><span className="font-mono text-xs">{row.original.itemCode}</span> {row.original.itemName}{row.original.process && <span className="block text-xs text-muted-foreground">{row.original.process}</span>}</span> },
    { accessorKey: 'qtySent', header: 'Sent', cell: ({ getValue }) => Number(getValue()), meta: { filterType: 'number' } },
    { accessorKey: 'qtyReceived', header: 'Back OK', cell: ({ getValue }) => Number(getValue()), meta: { filterType: 'number' } },
    { accessorKey: 'qtyRejected', header: 'Back rejected', cell: ({ getValue }) => Number(getValue()) || '—', meta: { filterType: 'number' } },
    {
      accessorKey: 'atVendor', header: 'At vendor', meta: { filterType: 'number' },
      cell: ({ row }) => {
        const r = row.original
        if (!r.atVendor) return '—'
        return (
          <span className={r.pastLimit ? 'font-semibold text-destructive' : r.nearLimit ? 'font-semibold text-amber-700' : ''}>
            {r.atVendor}{r.daysOut != null && <span className="block text-xs font-normal">{r.daysOut} days</span>}
          </span>
        )
      },
    },
    {
      accessorKey: 'value', header: 'Value', meta: { filterType: 'number' },
      cell: ({ row }) => Number(row.original.valuePerPiece) > 0
        ? formatCurrency(row.original.value)
        : <span className="text-amber-700">Set the value</span>,
    },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' } },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => navigate(`/production/job-work/${row.original.id}/print`)}><FileText className="mr-1 h-3 w-3" />Print</Button>
          <EwayBillButton url={`/production/job-work/challans/${row.original.id}/eway-bill`} className="inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs hover:bg-muted disabled:opacity-50" />
          {editable && row.original.status === 'OPEN' && !row.original.taskId && (
            <Button size="sm" onClick={() => setReceiving(row.original)}>Receive</Button>
          )}
          {editable && row.original.status === 'OPEN' && (
            <Button size="sm" variant="ghost" onClick={() => setEditing(row.original)} aria-label={`Edit ${row.original.challanNo}`}><Pencil className="h-3.5 w-3.5" /></Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-4">
      {editable && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">Challans of batches are made when pieces are sent from the board. Goods already at a vendor from before: add them by hand.</p>
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>Add challan by hand</Button>
        </div>
      )}
      {!!s && (s.pastLimit > 0 || s.nearLimit > 0) && (
        <p role="alert" className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {s.pastLimit > 0 && <><b>{s.pastLimit}</b> challan{s.pastLimit === 1 ? ' has' : 's have'} goods at a vendor for over a year — under GST they now count as supplied; talk to your accountant. </>}
            {s.nearLimit > 0 && <><b>{s.nearLimit}</b> more {s.nearLimit === 1 ? 'is' : 'are'} past 300 days: get the goods back before one year.</>}
          </span>
        </p>
      )}
      <DataTable
        {...tableQuery.tableProps}
        capabilities={data?.tableCapabilities}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        error={error instanceof Error ? error.message : undefined}
        onRetry={() => { void refetch() }}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onExport={() => tableQuery.exportAll<Challan>(params => productionApi.getJobWorkChallans({ ...params }))}
        searchable
        searchPlaceholder="Search challan, vendor or item…"
        emptyMessage="No job-work challans yet. They are made when pieces are sent to a vendor from a batch's board."
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
      <EditChallanDialog challan={editing} onClose={() => setEditing(null)} />
      <OpeningChallanDialog open={adding} onClose={() => setAdding(false)} />
      <ReceiveChallanDialog challan={receiving} onClose={() => setReceiving(null)} />
    </div>
  )
}

function EditChallanDialog({ challan, onClose }: { challan: Challan | null; onClose: () => void }) {
  const qc = useQueryClient()
  const [form, setForm] = useState({ valuePerPiece: '', taxPct: '', hsnCode: '', vehicleNo: '', notes: '' })
  const [openedFor, setOpenedFor] = useState<string | null>(null)
  if (challan && openedFor !== challan.id) {
    setOpenedFor(challan.id)
    setForm({
      valuePerPiece: String(Number(challan.valuePerPiece)), taxPct: String(Number(challan.taxPct)), hsnCode: challan.hsnCode ?? '',
      vehicleNo: challan.vehicleNo ?? '', notes: challan.notes ?? '',
    })
  }
  if (!challan && openedFor) setOpenedFor(null)
  const save = useMutation({
    mutationFn: () => productionApi.updateJobWorkChallan(challan?.id as string, form),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['job-work'] }); toast({ title: `Challan ${challan?.challanNo} updated` }); onClose() },
    onError: (e) => toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }),
  })
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, [k]: e.target.value }))
  return (
    <Modal open={!!challan} onOpenChange={(o) => { if (!o) onClose() }} title={`Challan ${challan?.challanNo ?? ''}`}
      description="The value is the taxable value of the goods shown on the challan and in ITC-04 (no tax is charged when goods go for job work)."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</Button>
      </>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField label="Value per piece (₹)"><Input type="number" min={0} step="0.01" value={form.valuePerPiece} onChange={set('valuePerPiece')} /></FormField>
        <FormField label="GST rate of the goods (%)"><Input type="number" min={0} max={100} step="0.01" value={form.taxPct} onChange={set('taxPct')} /></FormField>
        <FormField label="HSN"><Input value={form.hsnCode} maxLength={8} inputMode="numeric" onChange={set('hsnCode')} /></FormField>
        <FormField label="Vehicle no."><Input value={form.vehicleNo} maxLength={50} onChange={set('vehicleNo')} /></FormField>
        <FormField label="Notes" className="sm:col-span-2"><Input value={form.notes} maxLength={2000} onChange={set('notes')} /></FormField>
      </div>
    </Modal>
  )
}

interface Itc04Data {
  table4: Record<string, string | number>[]
  table5A: Record<string, string | number>[]
  missingValue: number
  missingGstin: number
}

/** Indian financial-year half: Apr–Sep or Oct–Mar, the one before today */
const lastHalfYear = () => {
  const now = new Date()
  const y = now.getFullYear()
  const m = now.getMonth() + 1
  if (m >= 10) return { from: `${y}-04-01`, to: `${y}-09-30` }
  if (m >= 4) return { from: `${y - 1}-10-01`, to: `${y}-03-31` }
  return { from: `${y - 1}-04-01`, to: `${y - 1}-09-30` }
}

function Itc04() {
  const [range, setRange] = useState(lastHalfYear)
  const [asked, setAsked] = useState(range)
  const { data, isLoading, error, refetch } = useQuery<Itc04Data>({
    queryKey: ['itc04', asked.from, asked.to],
    queryFn: () => productionApi.getItc04(asked.from, asked.to),
  })
  const date = (v: unknown) => formatDate(v as string)
  const t4: ColumnDef<Record<string, string | number>>[] = [
    { accessorKey: 'jobWorkerGstin', header: 'GSTIN of job worker' },
    { accessorKey: 'jobWorkerState', header: 'State' },
    { accessorKey: 'jobWorkerName', header: 'Job worker' },
    { accessorKey: 'challanNo', header: 'Challan no.' },
    { accessorKey: 'challanDate', header: 'Challan date', cell: ({ getValue }) => date(getValue()), meta: { filterType: 'date', csvValue: (_r: unknown, v: unknown) => String(v).slice(0, 10) } },
    { accessorKey: 'typeOfGoods', header: 'Type of goods' },
    { accessorKey: 'description', header: 'Description' },
    { accessorKey: 'hsnCode', header: 'HSN' },
    { accessorKey: 'uqc', header: 'UQC' },
    { accessorKey: 'qty', header: 'Qty', meta: { filterType: 'number' } },
    { accessorKey: 'taxableValue', header: 'Taxable value', meta: { filterType: 'number' } },
    { accessorKey: 'igstRate', header: 'IGST %', meta: { filterType: 'number' } },
    { accessorKey: 'cgstRate', header: 'CGST %', meta: { filterType: 'number' } },
    { accessorKey: 'sgstRate', header: 'SGST %', meta: { filterType: 'number' } },
    { accessorKey: 'cessRate', header: 'Cess %', meta: { filterType: 'number' } },
  ]
  const t5: ColumnDef<Record<string, string | number>>[] = [
    { accessorKey: 'jobWorkerGstin', header: 'GSTIN of job worker' },
    { accessorKey: 'jobWorkerState', header: 'State' },
    { accessorKey: 'jobWorkerName', header: 'Job worker' },
    { accessorKey: 'originalChallanNo', header: 'Original challan no.' },
    { accessorKey: 'originalChallanDate', header: 'Original challan date', cell: ({ getValue }) => date(getValue()), meta: { filterType: 'date', csvValue: (_r: unknown, v: unknown) => String(v).slice(0, 10) } },
    { accessorKey: 'jobWorkerChallanNo', header: "Job worker's challan no." },
    { accessorKey: 'receivedOn', header: 'Received on', cell: ({ getValue }) => date(getValue()), meta: { filterType: 'date', csvValue: (_r: unknown, v: unknown) => String(v).slice(0, 10) } },
    { accessorKey: 'natureOfJobWork', header: 'Nature of job work' },
    { accessorKey: 'description', header: 'Description' },
    { accessorKey: 'uqc', header: 'UQC' },
    { accessorKey: 'qty', header: 'Qty', meta: { filterType: 'number' } },
    { accessorKey: 'rejectedQty', header: 'Of which rejected', meta: { filterType: 'number' } },
  ]
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1"><Label htmlFor="itc-from">From</Label><Input id="itc-from" type="date" className="w-44" value={range.from} onChange={(e) => setRange(r => ({ ...r, from: e.target.value }))} /></div>
        <div className="space-y-1"><Label htmlFor="itc-to">To</Label><Input id="itc-to" type="date" className="w-44" value={range.to} onChange={(e) => setRange(r => ({ ...r, to: e.target.value }))} /></div>
        <Button onClick={() => setAsked(range)} disabled={!range.from || !range.to}>Show</Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{serverMessage(error)}</p>}
      {!!data && (data.missingValue > 0 || data.missingGstin > 0) && (
        <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          {data.missingValue > 0 && <>{data.missingValue} challan line{data.missingValue === 1 ? ' has' : 's have'} no value — set it on the Challans tab. </>}
          {data.missingGstin > 0 && <>{data.missingGstin} job worker{data.missingGstin === 1 ? ' has' : 's have'} no GSTIN — add it on the vendor (unregistered job workers need their state).</>}
        </p>
      )}
      <h3 className="text-sm font-semibold">Table 4 — goods sent to job workers</h3>
      <DataTable tableId="itc04-table4" columns={t4} data={data?.table4 ?? []} isLoading={isLoading} onRetry={() => { void refetch() }} emptyMessage="Nothing was sent to a job worker in this period." />
      <h3 className="text-sm font-semibold">Table 5A — goods received back from job workers</h3>
      <DataTable tableId="itc04-table5a" columns={t5} data={data?.table5A ?? []} isLoading={isLoading} onRetry={() => { void refetch() }} emptyMessage="Nothing came back from a job worker in this period." />
      <p className="text-xs text-muted-foreground">
        Export each table with the table's export button and copy the rows into the ITC-04 offline tool of the GST portal. Challans
        sent before job-work challans were recorded in this system are not included.
      </p>
    </div>
  )
}
