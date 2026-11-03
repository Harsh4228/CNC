import { useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Play, CheckCircle, Clock } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/use-toast'
import { maintenanceApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'

const workLogSchema = z.object({
  technicianId: z.string().min(1, 'Technician ID required'),
  workDone: z.string().min(1, 'Work description required'),
  notes: z.string().optional(),
})
type WorkLogForm = z.infer<typeof workLogSchema>

const resolveSchema = z.object({
  resolution: z.string().min(1, 'Resolution is required'),
})
type ResolveForm = z.infer<typeof resolveSchema>

export default function MaintenanceTicketDetail() {
  const { id } = useParams<{ id: string }>()
  const qc = useQueryClient()
  const [logModalOpen, setLogModalOpen] = useState(false)
  const [resolveModalOpen, setResolveModalOpen] = useState(false)

  const { data: ticket, isLoading } = useQuery({
    queryKey: ['maintenance-ticket', id],
    queryFn: () => maintenanceApi.getTicket(id!),
  })

  const workLogForm = useForm<WorkLogForm>({ resolver: zodResolver(workLogSchema) })
  const resolveForm = useForm<ResolveForm>({ resolver: zodResolver(resolveSchema) })

  const startMutation = useMutation({
    mutationFn: () => maintenanceApi.startTicket(id!),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['maintenance-ticket', id] }); toast({ title: 'Ticket started' }) },
  })

  const logWorkMutation = useMutation({
    mutationFn: (data: WorkLogForm) => maintenanceApi.logWork(id!, {
      ...data,
      startTime: new Date().toISOString(),
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance-ticket', id] })
      toast({ title: 'Work logged' })
      setLogModalOpen(false)
      workLogForm.reset()
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const resolveMutation = useMutation({
    mutationFn: (data: ResolveForm) => maintenanceApi.resolveTicket(id!, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance-ticket', id] })
      toast({ title: 'Ticket resolved' })
      setResolveModalOpen(false)
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const closeMutation = useMutation({
    mutationFn: () => maintenanceApi.closeTicket(id!, {}),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['maintenance-ticket', id] }); toast({ title: 'Ticket closed' }) },
  })

  const workLogs: any[] = (ticket as any)?.workLogs || []

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-52" />
        <div className="grid gap-6 md:grid-cols-2">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
        <Skeleton className="h-32 w-full" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Ticket: ${(ticket as any)?.ticketNo || ''}`}
        description={(ticket as any)?.description}
        breadcrumbs={[{ label: 'Maintenance' }, { label: 'Tickets', href: '/maintenance/tickets' }, { label: (ticket as any)?.ticketNo || '' }]}
        backHref="/maintenance/tickets"
        actions={
          <div className="flex gap-2">
            {(ticket as any)?.status === 'OPEN' && (
              <Button onClick={() => startMutation.mutate()}>
                <Play className="mr-2 h-4 w-4" />Start Work
              </Button>
            )}
            {(ticket as any)?.status === 'IN_PROGRESS' && (
              <>
                <Button variant="outline" onClick={() => setLogModalOpen(true)}>
                  <Clock className="mr-2 h-4 w-4" />Log Work
                </Button>
                <Button onClick={() => setResolveModalOpen(true)}>
                  <CheckCircle className="mr-2 h-4 w-4" />Resolve
                </Button>
              </>
            )}
            {(ticket as any)?.status === 'RESOLVED' && (
              <Button onClick={() => closeMutation.mutate()}>
                <CheckCircle className="mr-2 h-4 w-4" />Close Ticket
              </Button>
            )}
          </div>
        }
      />

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Ticket Details</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Ticket No</span><span className="font-mono font-medium">{(ticket as any)?.ticketNo || '-'}</span></div>
            {(ticket as any)?.machineName && <div className="flex justify-between"><span className="text-muted-foreground">Machine</span><span>{(ticket as any).machineCode} — {(ticket as any).machineName}</span></div>}
            {(ticket as any)?.reportedByName && <div className="flex justify-between"><span className="text-muted-foreground">Reported By</span><span>{(ticket as any).reportedByName}</span></div>}
            <div className="flex justify-between"><span className="text-muted-foreground">Type</span><span>{(ticket as any)?.ticketType}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Priority</span><StatusBadge status={(ticket as any)?.priority || ''} /></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Status</span><StatusBadge status={(ticket as any)?.status || ''} /></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Description</span><span className="text-right max-w-[200px]">{(ticket as any)?.description || '-'}</span></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Timeline</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Reported At</span><span>{formatDateTime((ticket as any)?.reportedAt)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Created At</span><span>{formatDateTime((ticket as any)?.createdAt)}</span></div>
            {(ticket as any)?.downtimeMin != null && (
              <div className="flex justify-between"><span className="text-muted-foreground">Machine Downtime</span><span>{(ticket as any).downtimeMin} min</span></div>
            )}
            {Number((ticket as any)?.totalWorkMin ?? 0) > 0 && (
              <div className="flex justify-between"><span className="text-muted-foreground">Logged Work</span><span>{(ticket as any).totalWorkMin} min</span></div>
            )}
            {(ticket as any)?.sparePartsCost !== undefined && (
              <div className="flex justify-between"><span className="text-muted-foreground">Spare Parts Cost</span><span>₹{Number((ticket as any).sparePartsCost).toLocaleString('en-IN')}</span></div>
            )}
            {(ticket as any)?.resolution && (
              <div className="pt-2 border-t">
                <p className="text-muted-foreground mb-1">Resolution</p>
                <p>{(ticket as any).resolution}</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Work Logs</CardTitle></CardHeader>
        <CardContent>
          {workLogs.length === 0 ? (
            <p className="text-muted-foreground text-sm text-center py-4">No work logs yet</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="py-2 text-left">Technician</th>
                  <th className="py-2 text-left">Work Done</th>
                  <th className="py-2 text-left">Notes</th>
                  <th className="py-2 text-left">Time</th>
                </tr>
              </thead>
              <tbody>
                {workLogs.map((log: any) => (
                  <tr key={log.id} className="border-b">
                    <td className="py-2">{log.technicianName ?? <span className="font-mono text-xs">{log.technicianId?.slice(0, 8)}…</span>}</td>
                    <td className="py-2">{log.workDone || '-'}</td>
                    <td className="py-2 text-muted-foreground">{log.notes || '-'}</td>
                    <td className="py-2">{log.startTime ? formatDateTime(log.startTime) : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Modal open={logModalOpen} onOpenChange={setLogModalOpen} title="Log Work"
        footer={<>
          <Button variant="outline" onClick={() => setLogModalOpen(false)}>Cancel</Button>
          <Button onClick={workLogForm.handleSubmit((d) => logWorkMutation.mutate(d))} disabled={logWorkMutation.isPending}>
            {logWorkMutation.isPending ? 'Saving...' : 'Save'}
          </Button>
        </>}
      >
        <form className="space-y-4">
          <FormField label="Technician Employee ID" required error={workLogForm.formState.errors.technicianId?.message}>
            <Input {...workLogForm.register('technicianId')} placeholder="Technician UUID" />
          </FormField>
          <FormField label="Work Done" required error={workLogForm.formState.errors.workDone?.message}>
            <Textarea {...workLogForm.register('workDone')} placeholder="Describe what was done..." rows={3} />
          </FormField>
          <FormField label="Notes / Parts Used" error={workLogForm.formState.errors.notes?.message}>
            <Input {...workLogForm.register('notes')} placeholder="Parts replaced, spare parts used..." />
          </FormField>
        </form>
      </Modal>

      <Modal open={resolveModalOpen} onOpenChange={setResolveModalOpen} title="Resolve Ticket"
        footer={<>
          <Button variant="outline" onClick={() => setResolveModalOpen(false)}>Cancel</Button>
          <Button onClick={resolveForm.handleSubmit((d) => resolveMutation.mutate(d))} disabled={resolveMutation.isPending}>
            {resolveMutation.isPending ? 'Resolving...' : 'Resolve Ticket'}
          </Button>
        </>}
      >
        <form className="space-y-4">
          <FormField label="Resolution" required error={resolveForm.formState.errors.resolution?.message}>
            <Textarea {...resolveForm.register('resolution')} placeholder="How was the issue resolved?" rows={3} />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}
