import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowLeft, Save } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import type { Machine } from '@/types'
import {
  MachineFields, machineSchema, machinePayload, machineErrorMessage, EMPTY_MACHINE, type MachineFormData,
} from './MachineFields'

/** New machine. An existing machine is edited in place on its own page (old /:id/edit links land there). */
export default function MachineForm() {
  const { id } = useParams<{ id: string }>()
  if (id) return <Navigate to={`/master/machines/${id}?mode=edit`} replace />
  return <NewMachineForm />
}

function NewMachineForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const showCosts = usePermissions().can('costing.view') // cost fields are only sent to roles with costing.view

  const form = useForm<MachineFormData>({
    resolver: zodResolver(machineSchema),
    defaultValues: EMPTY_MACHINE,
  })

  const mutation = useMutation({
    mutationFn: (d: MachineFormData) => masterApi.createMachine(machinePayload(d, showCosts)),
    onSuccess: (saved: Machine) => {
      qc.invalidateQueries({ queryKey: ['machines'] })
      toast({ title: 'Machine created' })
      navigate(`/master/machines/${saved?.id}`)
    },
    onError: (error: any) => {
      toast({ title: 'Error', description: machineErrorMessage(error), variant: 'destructive' })
    },
  })

  const backTo = '/master/machines'

  return (
    <form onSubmit={form.handleSubmit((d) => mutation.mutate(d))} className="space-y-6">
      <PageHeader
        title="New Machine"
        description="Machine details, specification and cost heads"
        breadcrumbs={[
          { label: 'Master Data' },
          { label: 'Machines', href: '/master/machines' },
          { label: 'New' },
        ]}
        actions={<>
          <Button type="button" variant="outline" onClick={() => navigate(backTo)}><ArrowLeft className="mr-2 h-4 w-4" />Cancel</Button>
          <Button type="submit" disabled={mutation.isPending}><Save className="mr-2 h-4 w-4" />{mutation.isPending ? 'Saving...' : 'Save Machine'}</Button>
        </>}
      />

      <MachineFields form={form} showCosts={showCosts} />

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => navigate(backTo)}>Cancel</Button>
        <Button type="submit" disabled={mutation.isPending}><Save className="mr-2 h-4 w-4" />{mutation.isPending ? 'Saving...' : 'Save Machine'}</Button>
      </div>
    </form>
  )
}
