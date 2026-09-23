import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, FileText, AlertTriangle } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { safetyApi } from '@/lib/api'
import { useToast } from '@/components/ui/use-toast'
import { formatDate } from '@/lib/utils'

const schema = z.object({
  docType: z.string().min(1, 'Document type required'),
  docNo: z.string().min(1, 'Document number required'),
  title: z.string().min(1, 'Title required'),
  issuedBy: z.string().min(1, 'Issued by required'),
  validFrom: z.string().min(1, 'Valid from required'),
  validUntil: z.string().optional(),
  notes: z.string().optional(),
})
type FormData = z.infer<typeof schema>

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
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('ALL')
  const [page, setPage] = useState(1)
  const queryClient = useQueryClient()
  const { toast } = useToast()

  const { data, isLoading } = useQuery({
    queryKey: ['safety-documents', search, typeFilter, page],
    queryFn: () => safetyApi.getDocuments({ search, type: typeFilter !== 'ALL' ? typeFilter : undefined, page, pageSize: 20 }),
  })

  const { data: expiring } = useQuery({
    queryKey: ['safety-docs-expiring'],
    queryFn: () => safetyApi.getExpiringDocuments(),
  })

  const form = useForm<FormData>({ resolver: zodResolver(schema) })

  const createMutation = useMutation({
    mutationFn: (data: FormData) => safetyApi.createDocument(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['safety-documents'] })
      toast({ title: 'Document added to register' })
      setOpen(false)
      form.reset()
    },
    onError: () => toast({ title: 'Failed to save document', variant: 'destructive' }),
  })

  const docs: SafetyDoc[] = data?.items || []

  const columns: ColumnDef<SafetyDoc>[] = [
    { accessorKey: 'docNo', header: 'Doc #', cell: ({ row }) => <span className="font-mono text-sm">{row.original.docNo}</span> },
    { accessorKey: 'docType', header: 'Type', cell: ({ row }) => <Badge variant="outline">{row.original.docType}</Badge> },
    { accessorKey: 'title', header: 'Title' },
    { accessorKey: 'issuedBy', header: 'Issued By' },
    {
      accessorKey: 'validFrom',
      header: 'Valid From',
      cell: ({ row }) => formatDate(row.original.validFrom),
    },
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
      },
    },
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
          <Button onClick={() => setOpen(true)}>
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

      <DataTable
        columns={columns}
        data={docs}
        isLoading={isLoading}
        pagination={{ page, limit: data?.pageSize ?? 20, total: data?.total ?? 0, totalPages: Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)) }}
        onPageChange={setPage}
      />

      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Add Document to Register"
        description="Record a safety, compliance, or certification document"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={form.handleSubmit((d) => createMutation.mutate(d))} disabled={createMutation.isPending}>
              Save Document
            </Button>
          </div>
        }
      >
        <form className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Document Type" required error={form.formState.errors.docType?.message}>
              <Select onValueChange={(v) => form.setValue('docType', v)}>
                <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                <SelectContent>
                  {DOC_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>{t}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Document Number" required error={form.formState.errors.docNo?.message}>
              <Input {...form.register('docNo')} placeholder="e.g., ISO-2024-001" />
            </FormField>
          </div>
          <FormField label="Title / Description" required error={form.formState.errors.title?.message}>
            <Input {...form.register('title')} placeholder="Document title" />
          </FormField>
          <FormField label="Issued By" required error={form.formState.errors.issuedBy?.message}>
            <Input {...form.register('issuedBy')} placeholder="Issuing authority or body" />
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Valid From" required error={form.formState.errors.validFrom?.message}>
              <Input type="date" {...form.register('validFrom')} />
            </FormField>
            <FormField label="Valid Until (leave blank if permanent)">
              <Input type="date" {...form.register('validUntil')} />
            </FormField>
          </div>
          <FormField label="Notes">
            <Textarea {...form.register('notes')} placeholder="Any additional notes..." rows={2} />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}
