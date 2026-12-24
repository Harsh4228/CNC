import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { safetyApi } from '@/lib/api'
import { useToast } from '@/components/ui/use-toast'
import { DateInput } from '@/components/ui/date-input'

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

const DOC_TYPES = [
  'Calibration Certificate', 'Machine Safety Certificate', 'Fire NOC',
  'ISO 9001 Certificate', 'IATF 16949 Certificate', 'Factory License',
  'Pollution Control NOC', 'Employee Medical Record', 'Training Certificate',
  'Equipment Inspection Report', 'Chemical MSDS', 'First Aid Cert', 'Other'
]

/** Add a document to the safety register (/safety/documents/new). */
export default function SafetyDocumentForm() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const form = useForm<FormData>({ resolver: zodResolver(schema) })

  const createMutation = useMutation({
    mutationFn: (data: FormData) => safetyApi.createDocument(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['safety-documents'] })
      toast({ title: 'Document added to register' })
      navigate('/safety/documents')
    },
    onError: () => toast({ title: 'Failed to save document', variant: 'destructive' }),
  })

  return (
    <FormPage
      title="Add Document to Register"
      description="Record a safety, compliance, or certification document"
      breadcrumbs={[{ label: 'Safety' }, { label: 'Documents', href: '/safety/documents' }, { label: 'New' }]}
      backTo="/safety/documents"
      onSubmit={form.handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
      submitLabel="Save Document"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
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
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Valid From" required error={form.formState.errors.validFrom?.message}>
            <DateInput {...form.register('validFrom')} />
          </FormField>
          <FormField label="Valid Until (leave blank if permanent)">
            <DateInput {...form.register('validUntil')} />
          </FormField>
        </div>
        <FormField label="Notes">
          <Textarea {...form.register('notes')} placeholder="Any additional notes..." rows={2} />
        </FormField>
      </div>
    </FormPage>
  )
}
