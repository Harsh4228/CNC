import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Download } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { tagsApi } from '@/lib/api'
import type { TagBatch } from '@/lib/api/tags'
import { apiMessage } from '@/lib/errors'
import { formatDate } from '@/lib/utils'
import { printInNewWindow } from '@/lib/qualityDocs'
import { rawTag, tagSheetsDocument } from '@/lib/tagDocs'

type Row = TagBatch & { issuedQty: number }

/** Tags → a lot: the batches made from it. The lot's raw material tag is downloaded here; a batch opens its other tags. */
export default function TagLot() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['tags-lot', id], queryFn: () => tagsApi.lot(id) })

  if (isLoading) return <MachineLoader label="Loading batches..." />
  if (error || !data) {
    return <div className="p-6 text-sm">Could not load the lot. <button type="button" className="text-primary underline" onClick={() => refetch()}>Try again</button></div>
  }
  const { company, item, lot, batches } = data

  const downloadRaw = async () => {
    try {
      const ok = await printInNewWindow(() => tagSheetsDocument(`Raw material tag ${lot.lotNo}`,
        [rawTag(company, item, { lotNo: lot.lotNo, qtyReceived: lot.qtyReceived, heatNo: lot.supplierLotNo })]))
      if (!ok) toast({ title: 'Allow pop-ups to open the tag', variant: 'destructive' })
    } catch (e) { toast({ title: 'Could not make the tag', description: apiMessage(e), variant: 'destructive' }) }
  }

  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'woNo', header: 'Batch', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'poNo', header: 'PO no.', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    { accessorKey: 'issuedQty', header: 'Taken from lot', meta: { filterType: 'number' }, cell: ({ getValue }) => <span className="tabular-nums">{getValue() as number}</span> },
    { accessorKey: 'qty', header: 'Batch qty', meta: { filterType: 'number' }, cell: ({ getValue }) => <span className="tabular-nums">{getValue() as number}</span> },
    { accessorKey: 'qtyCompleted', header: 'Good', meta: { filterType: 'number' }, cell: ({ getValue }) => <span className="tabular-nums">{getValue() as number}</span> },
    { accessorKey: 'qtyRejected', header: 'Rejected', meta: { filterType: 'number' }, cell: ({ getValue }) => <span className="tabular-nums">{getValue() as number}</span> },
    { accessorKey: 'dueDate', header: 'Due', cell: ({ getValue }) => (getValue() ? formatDate(getValue() as string) : '—') },
  ]

  return (
    <div className="space-y-5">
      <PageHeader title={`Lot ${lot.lotNo}`}
        description={`${item.code} · ${item.name} — received ${formatDate(lot.receivedOn)} on challan ${lot.challanNo}, ${lot.qtyAvailable} of ${lot.qtyReceived} left. Open a batch for its other tags.`}
        breadcrumbs={[{ label: 'Tags', href: '/tags' }, { label: item.code, href: `/tags/items/${item.id}` }, { label: lot.lotNo }]}
        backHref={`/tags/items/${item.id}`}
        actions={<Button type="button" onClick={downloadRaw}><Download className="mr-2 h-4 w-4" />Raw material tag</Button>} />
      <DataTable<Row, unknown> columns={columns} data={batches} onRowClick={(r) => navigate(`/tags/batches/${r.id}`)}
        searchable searchPlaceholder="Search batch or PO…" emptyMessage="No batch has taken material from this lot yet." />
    </div>
  )
}
