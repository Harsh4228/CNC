import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Download } from 'lucide-react'
import { toast } from '@/components/ui/use-toast'
import { tagsApi } from '@/lib/api'
import type { TagLotRow } from '@/lib/api/tags'
import { apiMessage } from '@/lib/errors'
import { formatDate } from '@/lib/utils'
import { printInNewWindow } from '@/lib/qualityDocs'
import { rawTag, tagSheetsDocument } from '@/lib/tagDocs'

/** Tags → an item: all its lots. The raw material tag is downloaded here, per lot; a lot opens its batches. */
export default function TagItem() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['tags-item', id], queryFn: () => tagsApi.item(id) })

  if (isLoading) return <MachineLoader label="Loading lots..." />
  if (error || !data) {
    return <div className="p-6 text-sm">Could not load the item. <button type="button" className="text-primary underline" onClick={() => refetch()}>Try again</button></div>
  }
  const { company, item, lots } = data

  const downloadRaw = async (lot: TagLotRow) => {
    try {
      const ok = await printInNewWindow(() => tagSheetsDocument(`Raw material tag ${lot.lotNo}`,
        [rawTag(company, item, { lotNo: lot.lotNo, qtyReceived: lot.qtyReceived, heatNo: lot.supplierLotNo })]))
      if (!ok) toast({ title: 'Allow pop-ups to open the tag', variant: 'destructive' })
    } catch (e) { toast({ title: 'Could not make the tag', description: apiMessage(e), variant: 'destructive' }) }
  }

  const columns: ColumnDef<TagLotRow>[] = [
    { accessorKey: 'lotNo', header: 'Lot', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'receivedOn', header: 'Received', cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'challanNo', header: 'Challan' },
    { accessorKey: 'supplierLotNo', header: 'Heat / supplier lot', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'qtyReceived', header: 'Received qty', meta: { filterType: 'number' }, cell: ({ getValue }) => <span className="tabular-nums">{getValue() as number}</span> },
    { accessorKey: 'qtyAvailable', header: 'Left', meta: { filterType: 'number' }, cell: ({ getValue }) => <span className="tabular-nums">{getValue() as number}</span> },
    { accessorKey: 'batchCount', header: 'Batches', meta: { filterType: 'number' }, cell: ({ getValue }) => <span className="tabular-nums">{getValue() as number}</span> },
    {
      id: 'raw', header: 'Raw material tag', enableSorting: false, meta: { filterable: false },
      cell: ({ row }) => (
        <Button type="button" variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); void downloadRaw(row.original) }}>
          <Download className="mr-1.5 h-4 w-4" />Download
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-5">
      <PageHeader title={`${item.code} · ${item.name}`} description="Lots of this item. Download a lot's raw material tag, or open a lot to see its batches."
        breadcrumbs={[{ label: 'Tags', href: '/tags' }, { label: item.code }]} backHref="/tags" />
      <DataTable<TagLotRow, unknown> columns={columns} data={lots} onRowClick={(r) => navigate(`/tags/lots/${r.id}`)}
        searchable searchPlaceholder="Search lot, challan or heat no…" emptyMessage="This item has no lots yet." />
    </div>
  )
}
