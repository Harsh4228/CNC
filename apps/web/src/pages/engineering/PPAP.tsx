import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Download, CheckCircle, XCircle, Upload } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { formatDate, getFileUrl } from '@/lib/utils'

type PpapRow = {
  id: string
  itemId: string
  customerId: string
  docType: string
  filePath: string | null
  status: 'PENDING' | 'SUBMITTED' | 'APPROVED' | 'REJECTED'
  submittedAt: string | null
  approvedAt: string | null
  notes: string | null
  item: { name: string | null; code: string | null }
  customer: { name: string | null; code: string | null }
}

export default function PPAP() {
  const tableQuery = useTableQuery('pages-engineering-ppap')


  const qc = useQueryClient()
  const navigate = useNavigate()
  const [reuploadDoc, setReuploadDoc] = useState<PpapRow | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['ppap-docs', ...tableQuery.queryKey],
    queryFn: () => engineeringApi.getPPAPDocuments({ ...tableQuery.params }),
    select: (d: any) => d,
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: FormData | Record<string, unknown> }) =>
      engineeringApi.updatePPAPDocument(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ppap-docs'] })
      toast({ title: 'PPAP document updated' })
      setReuploadDoc(null)
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const handleStatusChange = (doc: PpapRow, status: 'SUBMITTED' | 'APPROVED' | 'REJECTED') => {
    updateMutation.mutate({ id: doc.id, data: { status } })
  }

  const columns: ColumnDef<PpapRow>[] = [
    {
      id: 'item',
      header: 'Part / Item',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="font-medium text-sm">{r.item?.name || '-'}</p>
          <p className="text-xs text-muted-foreground font-mono">{r.item?.code}</p>
        </div>
      ), accessorFn: (record) => [record?.item?.name, record?.item?.code].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'customer',
      header: 'Customer',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="text-sm">{r.customer?.name || '-'}</p>
          <p className="text-xs text-muted-foreground font-mono">{r.customer?.code}</p>
        </div>
      ), accessorFn: (record) => [record?.customer?.name, record?.customer?.code].filter(value => value !== null && value !== undefined).join(' ')},
    {
      accessorKey: 'docType',
      header: 'Document Type',
      cell: ({ getValue }) => <span className="text-sm">{getValue() as string}</span>, meta: { filterType: 'select' }},
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
    {
      id: 'submitted',
      header: 'Submitted',
      cell: ({ row: { original: r } }) => (
        <span className="text-xs text-muted-foreground">{formatDate(r.submittedAt) || '—'}</span>
      ), accessorFn: (record) => record?.submittedAt},
    {
      id: 'approved',
      header: 'Approved',
      cell: ({ row: { original: r } }) => (
        <span className={`text-xs ${r.approvedAt ? 'text-green-600' : 'text-muted-foreground'}`}>
          {formatDate(r.approvedAt) || '—'}
        </span>
      ), accessorFn: (record) => record?.approvedAt},
    {
      id: 'file',
      header: 'File',
      cell: ({ row: { original: r } }) => {
        const url = getFileUrl(r.filePath)
        return url ? (
          <a href={url} target="_blank" rel="noreferrer">
            <Button variant="ghost" size="sm"><Download className="h-3.5 w-3.5 mr-1" />View</Button>
          </a>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => setReuploadDoc(r)}>
            <Upload className="h-3.5 w-3.5 mr-1" />Upload
          </Button>
        )
      }, accessorFn: (record) => record?.filePath},
    {
      id: 'actions',
      header: '',
      cell: ({ row: { original: r } }) => (
        <div className="flex gap-1">
          {r.status === 'PENDING' && (
            <Button variant="outline" size="sm" onClick={() => handleStatusChange(r, 'SUBMITTED')} disabled={updateMutation.isPending}>
              Submit
            </Button>
          )}
          {r.status === 'SUBMITTED' && (
            <>
              <Button variant="outline" size="sm" onClick={() => handleStatusChange(r, 'APPROVED')} disabled={updateMutation.isPending}>
                <CheckCircle className="h-3.5 w-3.5 mr-1 text-green-600" />Approve
              </Button>
              <Button variant="outline" size="sm" onClick={() => handleStatusChange(r, 'REJECTED')} disabled={updateMutation.isPending}>
                <XCircle className="h-3.5 w-3.5 mr-1 text-destructive" />Reject
              </Button>
            </>
          )}
          {r.status === 'REJECTED' && (
            <Button variant="outline" size="sm" onClick={() => handleStatusChange(r, 'SUBMITTED')} disabled={updateMutation.isPending}>
              Resubmit
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="PPAP"
        description="Production Part Approval Process — document submission and approval tracking"
        breadcrumbs={[{ label: 'Engineering' }, { label: 'PPAP' }]}
        actions={
          <Button onClick={() => navigate('/engineering/ppap/new')}>
            <Plus className="mr-2 h-4 w-4" />Add Document
          </Button>
        }
      />

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<PpapRow>(params => engineeringApi.getPPAPDocuments({ ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search PPAP documents..."
      />

      {/* File Re-upload Modal */}
      <Modal
        open={!!reuploadDoc}
        onOpenChange={(o) => { if (!o) setReuploadDoc(null) }}
        title="Upload Document File"
        description={reuploadDoc ? `${reuploadDoc.docType} — ${reuploadDoc.item?.name}` : ''}
        footer={
          <>
            <Button variant="outline" onClick={() => setReuploadDoc(null)}>Cancel</Button>
            <Button
              onClick={() => {
                const input = document.getElementById('ppap-reupload-file') as HTMLInputElement
                const file = input?.files?.[0]
                if (!file || !reuploadDoc) return
                const fd = new FormData()
                fd.append('file', file)
                updateMutation.mutate({ id: reuploadDoc.id, data: fd })
              }}
              disabled={updateMutation.isPending}
            >
              {updateMutation.isPending ? 'Uploading...' : 'Upload'}
            </Button>
          </>
        }
      >
        <FormField label="Document File">
          <Input id="ppap-reupload-file" type="file" accept=".pdf,.xlsx,.xls,.doc,.docx,.png,.jpg" />
        </FormField>
      </Modal>
    </div>
  )
}
