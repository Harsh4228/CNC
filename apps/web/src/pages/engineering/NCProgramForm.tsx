import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, masterApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

const CONTROLLERS = ['FANUC', 'SIEMENS', 'HAAS', 'MAZAK', 'MITSUBISHI', 'HEIDENHAIN', 'OKUMA', 'OTHER']
const NC_ACCEPT = '.nc,.mpf,.spf,.h,.tap,.ngc,.cnc,.eia,.iso,.min,.ptp,.txt'

// A program belongs to a routing step (its machine type); new uploads are DRAFT versions
type UploadForm = {
  itemId: string
  routingOperationId: string
  controller: string
  programNo: string
  description: string
  notes: string
  file: FileList | null
}

/** Upload NC program (was the "Upload NC Program" popup on the NC Programs list). */
export default function NCProgramForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [params] = useSearchParams()

  const { register, handleSubmit, control, watch, formState: { errors } } = useForm<UploadForm>({
    // Opened from an item's NC Programs tab: that item and setup come picked
    defaultValues: { itemId: params.get('itemId') ?? '', routingOperationId: params.get('step') ?? '', controller: 'FANUC', programNo: '', description: '', notes: '', file: null },
  })
  const itemId = watch('itemId')

  // Machining steps of the chosen item's routing (outsourced steps have no NC program)
  const { data: steps = [], isLoading: stepsLoading } = useQuery({
    queryKey: ['item-routing-ops', itemId],
    queryFn: () => masterApi.getItemRouting(itemId),
    enabled: !!itemId,
    select: (d: any) => ((d?.operations ?? []) as any[]).filter(o => !o.isExternal).sort((a, b) => a.sequence - b.sequence),
  })

  const uploadMutation = useMutation({
    mutationFn: (form: UploadForm) => {
      const fd = new FormData()
      fd.append('routingOperationId', form.routingOperationId)
      fd.append('controller', form.controller)
      fd.append('programNo', form.programNo)
      if (form.description) fd.append('description', form.description)
      if (form.notes) fd.append('notes', form.notes)
      if (form.file?.[0]) fd.append('file', form.file[0])
      return engineeringApi.uploadNCProgram(fd)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['nc-programs'] })
      toast({ title: 'Uploaded as a draft version', description: 'Prove it out on the machine, then release it (Versions).' })
      void qc.invalidateQueries({ queryKey: ['item-nc-programs'] })
      // Came from the item's NC Programs tab: back there
      if (params.get('itemId')) navigate(-1); else navigate('/engineering/nc-programs')
    },
    onError: (e: unknown) => toast({ title: 'Upload failed', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <FormPage
      title="Upload NC Program"
      description="Upload the CAM file for a routing step. An existing program number gets a new draft version."
      breadcrumbs={[{ label: 'Engineering' }, { label: 'NC Programs', href: '/engineering/nc-programs' }, { label: 'Upload' }]}
      backTo="/engineering/nc-programs"
      onSubmit={handleSubmit((d) => uploadMutation.mutate(d))}
      saving={uploadMutation.isPending}
      submitLabel="Upload"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Part / Item" required error={errors.itemId?.message}>
          <Controller
            control={control}
            name="itemId"
            rules={{ required: 'Select an item' }}
            render={({ field }) => <ItemCombobox value={field.value} onChange={field.onChange} addNew />}
          />
        </FormField>
        <FormField label="Routing step" required error={errors.routingOperationId?.message}
          hint={itemId && !steps.length ? 'This item has no machining steps in its routing yet' : undefined}>
          <select {...register('routingOperationId', { required: 'Select the step' })} disabled={!itemId || stepsLoading}
            className="h-9 w-full rounded-md border bg-background px-2 text-sm">
            <option value="">{stepsLoading ? 'Loading steps…' : '— choose step —'}</option>
            {steps.map((s: any) => (
              <option key={s.id} value={s.id}>Op {s.sequence} — {s.operation?.name ?? '?'}{s.machineType ? ` (${s.machineType})` : ''}</option>
            ))}
          </select>
        </FormField>
        <FormField label="Controller">
          <select {...register('controller')} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
            {CONTROLLERS.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </FormField>
        <FormField label="Program No." required error={errors.programNo?.message}>
          <Input
            {...register('programNo', { required: 'Program number is required' })}
            placeholder="e.g. O1234, P-SHAFT-001"
            className="font-mono"
          />
        </FormField>
        <FormField label="Description" className="md:col-span-2">
          <Input {...register('description')} placeholder="Brief description of the program" />
        </FormField>
        <FormField label="NC File from CAM" required error={errors.file?.message as string | undefined} className="md:col-span-2">
          <Input type="file" accept={NC_ACCEPT} {...register('file', { required: 'Choose the file' })} />
        </FormField>
        <FormField label="Version Notes" className="md:col-span-2">
          <Textarea {...register('notes')} rows={2} placeholder="What was changed or set up in this version?" />
        </FormField>
      </div>
    </FormPage>
  )
}
