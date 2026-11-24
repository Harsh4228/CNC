import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

const PPAP_DOC_TYPES = [
  'Design Records',
  'Engineering Change Documents',
  'Customer Engineering Approval',
  'DFMEA',
  'PFMEA',
  'Control Plan',
  'MSA Study',
  'Dimensional Results',
  'Material / Performance Test Results',
  'Initial Process Studies (Cpk)',
  'Qualified Lab Documentation',
  'Appearance Approval Report',
  'Sample Parts',
  'Master Sample',
  'Checking Aids',
  'PSW (Part Submission Warrant)',
]

type CreateForm = {
  itemId: string
  customerId: string
  docType: string
  notes: string
  status: 'PENDING' | 'SUBMITTED'
  file: FileList | null
}

/** New PPAP document (was the "Add PPAP Document" popup on the PPAP list). */
export default function PPAPForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, control, formState: { errors } } = useForm<CreateForm>({
    defaultValues: { itemId: '', customerId: '', docType: '', notes: '', status: 'PENDING', file: null },
  })

  const createMutation = useMutation({
    mutationFn: (form: CreateForm) => {
      const fd = new FormData()
      fd.append('itemId', form.itemId)
      fd.append('customerId', form.customerId)
      fd.append('docType', form.docType)
      fd.append('status', form.status)
      if (form.notes) fd.append('notes', form.notes)
      if (form.file?.[0]) fd.append('file', form.file[0])
      return engineeringApi.createPPAPDocument(fd)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ppap-docs'] })
      toast({ title: 'PPAP document created' })
      navigate('/engineering/ppap')
    },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <FormPage
      title="Add PPAP Document"
      description="Record a PPAP document for a part and customer. Upload the file if available."
      breadcrumbs={[{ label: 'Engineering' }, { label: 'PPAP', href: '/engineering/ppap' }, { label: 'New' }]}
      backTo="/engineering/ppap"
      onSubmit={handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Part / Item" required error={errors.itemId?.message}>
          <Controller
            control={control}
            name="itemId"
            rules={{ required: 'Select a part' }}
            render={({ field }) => <ItemCombobox value={field.value} onChange={field.onChange} addNew />}
          />
        </FormField>
        <FormField label="Customer" required error={errors.customerId?.message}>
          <Controller
            control={control}
            name="customerId"
            rules={{ required: 'Select a customer' }}
            render={({ field }) => <CustomerCombobox value={field.value} onChange={field.onChange} addNew />}
          />
        </FormField>
        <FormField label="Document Type" required error={errors.docType?.message}>
          <Controller
            control={control}
            name="docType"
            rules={{ required: 'Select document type' }}
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger>
                  <SelectValue placeholder="Select PPAP document type..." />
                </SelectTrigger>
                <SelectContent>
                  {PPAP_DOC_TYPES.map(t => (
                    <SelectItem key={t} value={t}>{t}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
        <FormField label="Initial Status">
          <Controller
            control={control}
            name="status"
            render={({ field }) => (
              <Select value={field.value} onValueChange={(v) => field.onChange(v as 'PENDING' | 'SUBMITTED')}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="PENDING">Pending</SelectItem>
                  <SelectItem value="SUBMITTED">Submitted</SelectItem>
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
        <FormField label="Document File (optional)" className="md:col-span-2">
          <Input type="file" accept=".pdf,.xlsx,.xls,.doc,.docx,.png,.jpg" {...register('file')} />
        </FormField>
        <FormField label="Notes" className="md:col-span-2">
          <Textarea {...register('notes')} rows={2} placeholder="Any additional notes..." />
        </FormField>
      </div>
    </FormPage>
  )
}
