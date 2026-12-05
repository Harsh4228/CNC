import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'

const ADD_NEW = '__add_new__'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Operation, OperationType } from '@/types'
import { apiMessage } from '@/lib/errors'

/** The built-in kinds a new type can work like (machine work, by hand, outside) */
const KINDS: { code: OperationType; label: string }[] = [
  { code: 'MACHINING', label: 'Machining — on a machine' }, { code: 'DEBURRING', label: 'Deburring — by hand' },
  { code: 'ASSEMBLY', label: 'Assembly — by hand' }, { code: 'INSPECTION', label: 'Inspection — by hand' },
  { code: 'QUALITY_CHECK', label: 'Quality check — by hand' }, { code: 'EXTERNAL', label: 'Outside work — at a vendor' },
]

const schema = z.object({
  /** New operation: empty = the server gives the next OP-#### */
  code: z.string().trim().optional(),
  name: z.string().min(1, 'Required'),
  operationType: z.string().min(1, 'Required'),
  description: z.string().optional(),
})

/** Editing: the code stays required */
const editSchema = schema.extend({ code: z.string().trim().min(1, 'Required') })

type FormData = z.infer<typeof schema>

/** New operation (/master/operations/new) or edit operation (/master/operations/:id/edit). */
export default function OperationForm() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()

  // No single-get endpoint for operations: the operation is found in the list
  const { data: listData, isLoading } = useQuery({
    queryKey: ['operations', 'form-source'],
    queryFn: () => masterApi.getOperations({ page: 1, limit: 500 }),
    enabled: !!id,
  })
  const editing: Operation | null = id ? ((listData?.items as Operation[] | undefined)?.find((o) => o.id === id) ?? null) : null

  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(id ? editSchema : schema) })

  // The types to pick from (built-in + the company's own), adding a new one, removing an unused one
  const { data: types } = useQuery({ queryKey: ['operation-types'], queryFn: () => masterApi.getOperationTypes() })
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [newBase, setNewBase] = useState<OperationType>('MACHINING')
  const addType = useMutation({
    mutationFn: () => masterApi.addOperationType({ name: newName.trim(), baseType: newBase }),
    onSuccess: (t: { code: string; name: string }) => {
      void qc.invalidateQueries({ queryKey: ['operation-types'] })
      setValue('operationType', t.code)
      toast({ title: `Type ${t.name} added` })
      setAdding(false); setNewName('')
    },
    onError: (e) => toast({ title: 'Not added', description: apiMessage(e), variant: 'destructive' }),
  })
  const removeType = useMutation({
    mutationFn: (code: string) => masterApi.removeOperationType(code),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['operation-types'] }); toast({ title: 'Type removed' }) },
    onError: (e) => toast({ title: 'Not removed', description: apiMessage(e), variant: 'destructive' }),
  })

  useEffect(() => {
    if (!editing) return
    // An added type shows as itself (its code), else the built-in kind
    reset({ code: editing.code, name: editing.name, operationType: (editing as Operation & { typeCode?: string | null }).typeCode ?? editing.operationType, description: editing.description })
  }, [editing, reset])

  const mutation = useMutation({
    mutationFn: (d: FormData) => id ? masterApi.updateOperation(id, d) : masterApi.createOperation({ ...d, code: d.code || undefined }),
    onSuccess: (res: { data?: { code?: string } } | undefined) => {
      qc.invalidateQueries({ queryKey: ['operations'] })
      const code = res?.data?.code
      toast({ title: id || !code ? 'Operation saved' : `Operation ${code} created` })
      navigate('/master/operations')
    },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  if (id && isLoading) return <MachineLoader label="Loading operation..." />
  if (id && !editing) return <div className="p-6 text-sm text-muted-foreground">Operation not found.</div>

  return (
    <FormPage
      title={id ? 'Edit Operation' : 'New Operation'}
      description="Manufacturing operation"
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Operations', href: '/master/operations' }, { label: id ? 'Edit' : 'New' }]}
      backTo="/master/operations"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Code" required={!!id} error={errors.code?.message}>
          <Input {...register('code')} placeholder={id ? 'OP-0001' : 'Automatic (OP-0001…)'} />
        </FormField>
        <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} placeholder="Turning" /></FormField>
        <FormField label="Operation Type" required error={errors.operationType?.message}>
          <Select value={watch('operationType')} onValueChange={(v) => { if (v === ADD_NEW) setAdding(true); else setValue('operationType', v) }}>
            <SelectTrigger><SelectValue placeholder="Select type..." /></SelectTrigger>
            <SelectContent>
              {(types ?? []).map((t) => (
                <SelectItem key={t.code} value={t.code}>{t.name}{t.builtIn ? '' : ` (works like ${types?.find((x) => x.code === t.baseType)?.name ?? t.baseType})`}</SelectItem>
              ))}
              <SelectItem value={ADD_NEW} className="font-medium text-primary">+ Add new type…</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        {/* The company's own types: remove one nobody uses */}
        {(types ?? []).some((t) => !t.builtIn) && (
          <div className="md:col-span-2 rounded-md border p-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Your own operation types</p>
            <div className="flex flex-wrap gap-2">
              {(types ?? []).filter((t) => !t.builtIn).map((t) => (
                <span key={t.code} className="inline-flex items-center gap-1 rounded-full border bg-muted/40 py-0.5 pl-3 pr-1 text-sm">
                  {t.name}<span className="text-xs text-muted-foreground">· {t.used} op{t.used === 1 ? '' : 's'}</span>
                  <button type="button" title={t.used ? 'In use — change those operations first' : 'Remove this type'} disabled={t.used > 0 || removeType.isPending}
                    onClick={() => removeType.mutate(t.code)} className="rounded-full p-1 text-destructive hover:bg-destructive/10 disabled:opacity-30"><Trash2 className="h-3.5 w-3.5" /></button>
                </span>
              ))}
            </div>
          </div>
        )}
        <FormField label="Description" error={errors.description?.message} className="md:col-span-2"><Textarea {...register('description')} rows={2} /></FormField>
      </div>
      <Modal open={adding} onOpenChange={(o) => { if (!o) setAdding(false) }} title="New operation type"
        description="Name it, and say which kind it works like — that decides whether its steps need a machine, are done by hand, or go outside."
        footer={<>
          <Button type="button" variant="outline" onClick={() => setAdding(false)}>Cancel</Button>
          <Button type="button" disabled={addType.isPending || newName.trim().length < 2} onClick={() => addType.mutate()}>{addType.isPending ? 'Adding…' : 'Add type'}</Button>
        </>}>
        <div className="space-y-3">
          <FormField label="Type name" required><Input autoFocus value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Grinding, Welding, Heat treatment" /></FormField>
          <FormField label="Works like">
            <Select value={newBase} onValueChange={(v) => setNewBase(v as OperationType)}>
              <SelectTrigger aria-label="Works like"><SelectValue /></SelectTrigger>
              <SelectContent>{KINDS.map((k) => <SelectItem key={k.code} value={k.code}>{k.label}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
        </div>
      </Modal>
    </FormPage>
  )
}
