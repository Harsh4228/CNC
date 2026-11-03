import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  Wrench, AlertTriangle, CheckCircle2, Clock, Plus, ChevronDown, ChevronUp,
} from 'lucide-react'
import { LoadError } from '@/components/shopfloor/LoadError'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { maintenanceApi, shopfloorApi, masterApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'

const PRIORITY_STYLES: Record<string, string> = {
  LOW:      'bg-muted text-muted-foreground',
  MEDIUM:   'bg-primary/10 text-primary',
  HIGH:     'bg-amber-100 text-amber-800',
  CRITICAL: 'bg-red-100 text-red-800',
}
const STATUS_STYLES: Record<string, string> = {
  OPEN:        'bg-amber-100 text-amber-800',
  IN_PROGRESS: 'bg-primary/10 text-primary',
  RESOLVED:    'bg-emerald-100 text-emerald-800',
  CLOSED:      'bg-muted text-muted-foreground',
}

function ReportIssueModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()

  const { data: machinesData } = useQuery({
    queryKey: ['machines-list'],
    queryFn: () => masterApi.getMachines({ pageSize: 100 }),
    enabled: open,
  })

  const machines: any[] = (machinesData?.items ?? machinesData) || []

  const [form, setForm] = useState({
    machineId: '',
    ticketType: 'BREAKDOWN' as string,
    priority: 'HIGH' as string,
    description: '',
  })
  const [error, setError] = useState('')

  const mutation = useMutation({
    mutationFn: (data: unknown) => maintenanceApi.createTicket(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['my-maintenance-tickets'] })
      onClose()
      setForm({ machineId: '', ticketType: 'BREAKDOWN', priority: 'HIGH', description: '' })
      setError('')
    },
    onError: (err: any) => setError(err?.response?.data?.message ?? 'Failed to create ticket'),
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.machineId || !form.description) {
      setError('Machine and description are required')
      return
    }
    mutation.mutate({
      machineId: form.machineId,
      ticketType: form.ticketType,
      priority: form.priority,
      description: form.description,
      // reporter is recorded server-side from the logged-in user
    })
  }

  return (
    <Modal open={open} onOpenChange={onClose} title="Report Machine Issue" size="md"
      footer={<>
        <Button type="button" variant="outline" className="min-h-12" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="machine-issue-form" variant="destructive" className="min-h-12" disabled={mutation.isPending}>
          {mutation.isPending ? 'Submitting…' : 'Report Issue'}
        </Button>
      </>}>
      <form id="machine-issue-form" onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="issue-machine" className="text-sm font-semibold text-foreground block mb-1.5">Machine</label>
          <select
            id="issue-machine"
            className="operator-field"
            value={form.machineId}
            onChange={e => setForm(f => ({ ...f, machineId: e.target.value }))}
          >
            <option value="">Select machine…</option>
            {machines.map((m: any) => (
              <option key={m.id} value={m.id}>{m.code} — {m.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="issue-type" className="text-sm font-semibold text-foreground block mb-1.5">Issue Type</label>
          <select
            id="issue-type"
            className="operator-field"
            value={form.ticketType}
            onChange={e => setForm(f => ({ ...f, ticketType: e.target.value }))}
          >
            <option value="BREAKDOWN">Breakdown</option>
            <option value="PREVENTIVE">Preventive Maintenance</option>
            <option value="PREDICTIVE">Predictive Maintenance</option>
            <option value="MODIFICATION">Modification</option>
          </select>
        </div>
        <div>
          <p className="text-sm font-semibold text-foreground block mb-1.5">Priority</p>
          <div className="grid grid-cols-4 gap-2">
            {(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const).map(p => (
              <button
                key={p}
                type="button"
                aria-pressed={form.priority === p}
                onClick={() => setForm(f => ({ ...f, priority: p }))}
                className={cn(
                  'operator-choice rounded-xl border py-2 text-xs font-semibold',
                  form.priority === p
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-card text-foreground hover:border-primary/50'
                )}
              >
                {p}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label htmlFor="issue-description" className="text-sm font-semibold text-foreground block mb-1.5">Description</label>
          <textarea
            id="issue-description"
            rows={3}
            className="operator-field"
            placeholder="Describe the issue clearly — what happened, what you observed, any error codes…"
            value={form.description}
            onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
          />
        </div>
        {error && (
          <div role="alert" className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm">
            <AlertTriangle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" />
            <p className="text-red-800">{error}</p>
          </div>
        )}
      </form>
    </Modal>
  )
}

export default function OperatorMaintenance() {
  const { user } = useAuth()

  const { data: myJobs } = useQuery({
    queryKey: ['my-jobs'],
    queryFn: shopfloorApi.getMyJobs,
    refetchInterval: 60000,
  })

  const { data: ticketsData, isLoading, isError: ticketsFailed, refetch: refetchTickets, isFetching: ticketsFetching } = useQuery({
    queryKey: ['my-maintenance-tickets'],
    queryFn: () => maintenanceApi.getTickets({ mine: true, pageSize: 30 }),
    refetchInterval: 60000,
    enabled: !!user?.id,
  })
  // No tickets loaded → "no issues reported" would be a false empty state
  const loadFailed = ticketsFailed && !ticketsData

  const [reportOpen, setReportOpen] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const jobs: any[] = myJobs || []
  const tickets: any[] = (ticketsData?.items ?? ticketsData) || []

  // Counts come from the API (all of my tickets, not just this page)
  const open: number     = ticketsData?.summary?.open ?? 0
  const inProg: number   = ticketsData?.summary?.inProgress ?? 0
  const resolved: number = ticketsData?.summary?.resolved ?? 0

  return (
    <div className="operator-page space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-primary">SHOP FLOOR</p>
          <h1 className="text-2xl font-bold text-foreground">Issues</h1>
          <p className="text-muted-foreground text-sm">Machine issues reported by you</p>
        </div>
        <button
          onClick={() => setReportOpen(true)}
          className="operator-choice flex h-12 items-center justify-center gap-2 rounded-xl bg-red-600 px-5 text-base font-bold text-white hover:bg-red-700"
        >
          <AlertTriangle className="h-5 w-5" />
          Report Issue
        </button>
      </div>

      {/* Summary stat boxes */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl bg-card border p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-amber-700">{open}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Open</p>
        </div>
        <div className="rounded-xl bg-card border p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-primary">{inProg}</p>
          <p className="text-xs text-muted-foreground mt-0.5">In Progress</p>
        </div>
        <div className="rounded-xl bg-card border p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-emerald-700">{resolved}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Resolved</p>
        </div>
      </div>

      {/* Active job machines notice */}
      {jobs.filter(j => j.status === 'IN_PROGRESS').length > 0 && (
        <div className="flex items-start gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
          <Wrench className="h-5 w-5 text-primary shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-primary text-sm">Running jobs</p>
            <p className="text-foreground text-sm mt-0.5">
              {jobs.filter(j => j.status === 'IN_PROGRESS').map(j => j.machineName).filter(Boolean).join(', ') || 'Your active machine'} — report any issues immediately.
            </p>
          </div>
        </div>
      )}

      {/* Tickets list */}
      {isLoading && (
        <MachineLoader label="Loading tickets..." />
      )}

      {!isLoading && loadFailed && (
        <LoadError what="your tickets" onRetry={() => refetchTickets()} retrying={ticketsFetching} />
      )}

      {!isLoading && !loadFailed && tickets.length === 0 && (
        <div className="rounded-xl border bg-card p-10 text-center shadow-sm">
          <div className="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
            <Wrench className="h-8 w-8 text-primary" />
          </div>
          <p className="text-lg font-semibold text-foreground">No issues reported</p>
          <p className="text-muted-foreground mt-1 text-sm">
            Machine running fine. Report any problems immediately to avoid delays.
          </p>
          <button
            className="operator-choice mt-4 flex h-12 items-center justify-center gap-2 rounded-xl bg-red-600 px-6 text-base font-bold text-white hover:bg-red-700 mx-auto"
            onClick={() => setReportOpen(true)}
          >
            <Plus className="h-4 w-4" /> Report Issue
          </button>
        </div>
      )}

      {tickets.length > 0 && (
        <div className="space-y-3">
          {tickets.map((ticket: any) => {
            const isExpanded = expandedId === ticket.id
            const priorityStyle = PRIORITY_STYLES[ticket.priority] ?? 'bg-muted text-muted-foreground'
            const statusStyle   = STATUS_STYLES[ticket.status]    ?? 'bg-muted text-muted-foreground'
            return (
              <div key={ticket.id} className="rounded-xl border bg-card overflow-hidden shadow-sm">
                <button
                  className="operator-choice w-full flex items-center justify-between p-4 text-left hover:bg-muted/50"
                  aria-expanded={isExpanded}
                  onClick={() => setExpandedId(isExpanded ? null : ticket.id)}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <span className="font-mono font-semibold text-foreground">{ticket.ticketNo}</span>
                      <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-bold', statusStyle)}>
                        {ticket.status?.replace('_', ' ')}
                      </span>
                      <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-bold', priorityStyle)}>
                        {ticket.priority}
                      </span>
                    </div>
                    <p className="text-sm text-foreground font-medium truncate">{ticket.machineName ?? 'Machine'}</p>
                    <p className="text-sm text-muted-foreground truncate">{ticket.description}</p>
                    {ticket.createdAt && (
                      <p className="text-xs text-muted-foreground mt-0.5">{format(new Date(ticket.createdAt), 'dd MMM yyyy, HH:mm')}</p>
                    )}
                  </div>
                  {isExpanded
                    ? <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0 ml-2" />
                    : <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0 ml-2" />}
                </button>

                {isExpanded && (
                  <div className="app-panel-enter border-t bg-muted/30 px-4 py-3 text-sm space-y-1.5 break-words">
                    <p className="text-muted-foreground">Type: <span className="text-foreground font-medium">{ticket.ticketType}</span></p>
                    {ticket.assignedToName && <p className="text-muted-foreground">Assigned to: <span className="text-foreground font-medium">{ticket.assignedToName}</span></p>}
                    {ticket.resolvedAt && <p className="text-muted-foreground">Resolved: <span className="text-foreground font-medium">{format(new Date(ticket.resolvedAt), 'dd MMM, HH:mm')}</span></p>}
                    {ticket.resolution && <p className="text-muted-foreground">Resolution: <span className="text-foreground">{ticket.resolution}</span></p>}
                    {(ticket.status === 'OPEN' || ticket.status === 'IN_PROGRESS') && (
                      <p className="text-amber-800 font-medium">Maintenance team has been notified.</p>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Safety notice */}
      <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm">
        <AlertTriangle className="h-5 w-5 text-red-700 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-red-900 text-sm">Safety First</p>
          <p className="text-red-800 text-sm mt-0.5">
            If the machine makes an unusual sound, stops unexpectedly, or shows an error code — stop immediately, press E-Stop if needed, and report here.
          </p>
        </div>
      </div>

      <ReportIssueModal open={reportOpen} onClose={() => setReportOpen(false)} />
    </div>
  )
}
