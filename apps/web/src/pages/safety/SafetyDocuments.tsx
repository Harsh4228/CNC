import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, FileText, AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { safetyApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

interface SafetyDoc {
  id: string
  docType: string
  docNo: string
  title: string
  filePath?: string
  validFrom: string
  validUntil?: string
  issuedBy: string
  notes?: string
  isActive: boolean
  daysToExpiry?: number | null
  expiryStatus?: 'PERMANENT' | 'EXPIRED' | 'EXPIRING_30' | 'EXPIRING_90' | 'VALID'
}

const DOC_TYPES = [
  'Calibration Certificate', 'Machine Safety Certificate', 'Fire NOC',
  'ISO 9001 Certificate', 'IATF 16949 Certificate', 'Factory License',
  'Pollution Control NOC', 'Employee Medical Record', 'Training Certificate',
  'Equipment Inspection Report', 'Chemical MSDS', 'First Aid Cert', 'Other'
]

// expiryStatus / daysToExpiry are computed by the API; this only maps them to a badge.
const getDocStatus = (doc: SafetyDoc) => {
  const days = doc.daysToExpiry ?? 0
  switch (doc.expiryStatus) {
    case 'EXPIRED': return { label: 'Expired', className: 'border-red-300 text-red-700 bg-red-50' }
    case 'EXPIRING_30': return { label: `Expires in ${days}d`, className: 'border-orange-300 text-orange-700 bg-orange-50' }
    case 'EXPIRING_90': return { label: `Expires in ${days}d`, className: 'border-yellow-300 text-yellow-700 bg-yellow-50' }
    case 'VALID': return { label: 'Valid', className: 'border-green-300 text-green-700 bg-green-50' }
    default: return { label: 'Permanent', className: 'border-blue-300 text-blue-700 bg-blue-50' }
  }
}

export default function SafetyDocuments() {
  const tableQuery = useTableQuery('pages-safety-safety-documents')


  const navigate = useNavigate()
  const search = tableQuery.tableProps.serverQuery.search
  const setSearch = (search: string) => tableQuery.tableProps.onQueryChange({ ...tableQuery.tableProps.serverQuery, search, page: 1 })
  const [typeFilter, setTypeFilter] = useState('ALL')

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['safety-documents', typeFilter, ...tableQuery.queryKey],
    queryFn: () => safetyApi.getDocuments({ type: typeFilter !== 'ALL' ? typeFilter : undefined, ...tableQuery.params }),
  })

  const { data: expiring } = useQuery({
    queryKey: ['safety-docs-expiring'],
    queryFn: () => safetyApi.getExpiringDocuments(),
  })

  const docs: SafetyDoc[] = data?.items || []

  const columns: ColumnDef<SafetyDoc>[] = [
    { accessorKey: 'docNo', header: 'Doc #', cell: ({ row }) => <span className="font-mono text-sm">{row.original.docNo}</span> },
    { accessorKey: 'docType', header: 'Type', cell: ({ row }) => <Badge variant="outline">{row.original.docType}</Badge> , meta: { filterType: 'select' }},
    { accessorKey: 'title', header: 'Title' },
    { accessorKey: 'issuedBy', header: 'Issued By' },
    {
      accessorKey: 'validFrom',
      header: 'Valid From',
      cell: ({ row }) => formatDate(row.original.validFrom), meta: { filterType: 'date' }},
    {
      accessorKey: 'validUntil',
      header: 'Valid Until / Status',
      cell: ({ row }) => {
        const { label, className } = getDocStatus(row.original)
        return (
          <div className="space-y-1">
            <div className="text-sm">{row.original.validUntil ? formatDate(row.original.validUntil) : '—'}</div>
            <span className={`inline-block rounded border px-2 py-0.5 text-xs font-medium ${className}`}>{label}</span>
          </div>
        )
      }, meta: { filterType: 'date' }},
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex gap-2">
          {row.original.filePath && (
            <Button size="sm" variant="ghost" asChild>
              <a href={row.original.filePath} target="_blank" rel="noreferrer">
                <FileText className="h-4 w-4" />
              </a>
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Safety & Compliance Documents"
        description="Document register for calibration certs, licenses, ISO/IATF certificates and training records"
        actions={
          <Button onClick={() => navigate('/safety/documents/new')}>
            <Plus className="mr-2 h-4 w-4" /> Add Document
          </Button>
        }
      />

      {expiring && expiring.length > 0 && (
        <Card className="border-orange-300 bg-orange-50">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-orange-800 text-sm">
              <AlertTriangle className="h-4 w-4" />
              {expiring.length} document(s) expiring within 90 days — action required for ISO/IATF compliance
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {expiring.map((d: SafetyDoc) => (
                <Badge key={d.id} variant="outline" className="border-orange-500 text-orange-800">
                  {d.docType}: {d.title}
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex gap-3 flex-wrap">
        <Input
          placeholder="Search documents..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-56">
            <SelectValue placeholder="Filter by type" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Types</SelectItem>
            {DOC_TYPES.map((t) => (
              <SelectItem key={t} value={t}>{t}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<SafetyDoc>(params => safetyApi.getDocuments({ type: typeFilter !== 'ALL' ? typeFilter : undefined, ...params }))}
        columns={columns}
        data={docs}
        isLoading={isLoading}
        pagination={{ page: data?.page ?? tableQuery.params.page, limit: data?.pageSize ?? 20, total: data?.total ?? 0, totalPages: Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)) }}
        {...tableQuery.tableProps}
      />
    </div>
  )
}
