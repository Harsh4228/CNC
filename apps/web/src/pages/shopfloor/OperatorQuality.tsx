import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  ShieldCheck, AlertCircle, Plus, ChevronDown, ChevronUp, FileText,
} from 'lucide-react'
import { LoadError } from '@/components/shopfloor/LoadError'
import { Modal } from '@/components/shared/Modal'
import { qualityApi, shopfloorApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

const STATUS_STYLES: Record<string, string> = {
  PENDING:  'bg-amber-100 text-amber-800',
  PASS:     'bg-emerald-100 text-emerald-700',
  FAIL:     'bg-red-100 text-red-700',
  APPROVED: 'bg-emerald-100 text-emerald-700',
}

const TYPE_LABELS: Record<string, string> = {
  FIRST_PIECE: 'First Piece',
  IN_PROCESS:  'In-Process',
  FINAL:       'Final',
  INCOMING:    'Incoming',
}

function RequestInspectionModal({ open, onClose, jobs }: { open: boolean; onClose: () => void; jobs: any[] }) {
  const qc = useQueryClient()
  const { user } = useAuth()
  const [form, setForm] = useState({
    jobCardId: '',
    inspectionType: 'FIRST_PIECE' as string,
    notes: '',
  })
  const [error, setError] = useState('')

  const mutation = useMutation({
    mutationFn: (data: unknown) => qualityApi.createInspection(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['my-inspections'] })
      onClose()
      setForm({ jobCardId: '', inspectionType: 'FIRST_PIECE', notes: '' })
      setError('')
    },
    onError: (err: unknown) => setError(apiMessage(err) ?? 'Failed to create inspection request'),
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.jobCardId) {
      setError('Please select a job card')
      return
    }
    mutation.mutate({
      jobCardId: form.jobCardId,
      inspectionType: form.inspectionType,
      inspectorId: user?.id,
      status: 'PENDING',
      notes: form.notes || undefined,
    })
  }

  return (
    <Modal open={open} onOpenChange={onClose} title="Request Quality Inspection" size="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="text-sm font-semibold text-foreground block mb-1.5">Job Card</label>
          <select
            className="w-full rounded-xl border border-border bg-muted px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none focus:border-blue-500"
            value={form.jobCardId}
            onChange={e => setForm(f => ({ ...f, jobCardId: e.target.value }))}
          >
            <option value="" className="bg-card">Select job card…</option>
            {jobs.map(j => (
              <option key={j.id} value={j.id} className="bg-card">{j.jcNo} — {j.itemName}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-sm font-semibold text-foreground block mb-1.5">Inspection Type</label>
          <div className="grid grid-cols-3 gap-2">
            {(['FIRST_PIECE', 'IN_PROCESS', 'FINAL'] as const).map(t => (
              <button
                key={t}
                type="button"
                onClick={() => setForm(f => ({ ...f, inspectionType: t }))}
                className={cn(
                  'rounded-xl border py-2.5 text-xs font-semibold transition-colors',
                  form.inspectionType === t
                    ? 'border-blue-500 bg-blue-600 text-white'
                    : 'border-border bg-card text-foreground hover:border-blue-300'
                )}
              >
                {TYPE_LABELS[t]}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="text-sm font-semibold text-foreground block mb-1.5">Notes (optional)</label>
          <textarea
            rows={2}
            className="w-full rounded-xl border border-border bg-muted px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none focus:border-blue-500"
            placeholder="Describe what needs to be checked…"
            value={form.notes}
            onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
          />
        </div>
        {error && (
          <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm">
            <AlertCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" />
            <p className="text-red-700">{error}</p>
          </div>
        )}
        <button
          type="submit"
          disabled={mutation.isPending}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-base font-bold text-white hover:bg-emerald-700 transition-colors disabled:opacity-60"
        >
          {mutation.isPending ? 'Submitting…' : 'Request Inspection'}
        </button>
      </form>
    </Modal>
  )
}

export default function OperatorQuality() {
  const { data: myJobs, isError: jobsFailed, refetch: refetchJobs, isFetching: jobsFetching } = useQuery({
    queryKey: ['my-jobs'],
    queryFn: shopfloorApi.getMyJobs,
    refetchInterval: 60000,
  })

  const { data: inspData, isLoading, isError: inspFailed, refetch: refetchInsp, isFetching: inspFetching } = useQuery({
    queryKey: ['my-inspections'],
    queryFn: () => qualityApi.getInspections({ pageSize: 50 }),
    refetchInterval: 60000,
  })
  // Either list missing → "no inspections yet" would be a false empty state
  const loadFailed = (inspFailed && !inspData) || (jobsFailed && !myJobs)
  const retry = () => { if (inspFailed) void refetchInsp(); if (jobsFailed) void refetchJobs() }

  const [requestOpen, setRequestOpen] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const jobs: any[] = myJobs || []
  const allInspections: any[] = (inspData?.items ?? inspData) || []

  const jobIds = new Set(jobs.map(j => j.id))
  const myInspections = allInspections.filter((ins: any) => ins.jobCardId && jobIds.has(ins.jobCardId))

  const pending = myInspections.filter((i: any) => i.status === 'PENDING').length
  const passed  = myInspections.filter((i: any) => i.status === 'PASS' || i.status === 'APPROVED').length
  const failed  = myInspections.filter((i: any) => i.status === 'FAIL').length

  return (
    <div className="min-h-full bg-background p-4 space-y-5 pb-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">QUALITY</p>
          <p className="text-2xl font-bold text-foreground">Quality</p>
          <p className="text-muted-foreground text-sm">Inspections for your jobs</p>
        </div>
        <button
          onClick={() => setRequestOpen(true)}
          className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 text-base font-bold text-white hover:bg-blue-700 transition-colors"
        >
          <ShieldCheck className="h-5 w-5" />
          Request
        </button>
      </div>

      {/* Summary stat boxes */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-2xl bg-card border border-border p-4 text-center">
          <p className="text-2xl font-bold text-amber-800">{pending}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Pending</p>
        </div>
        <div className="rounded-2xl bg-card border border-border p-4 text-center">
          <p className="text-2xl font-bold text-emerald-700">{passed}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Passed</p>
        </div>
        <div className="rounded-2xl bg-card border border-border p-4 text-center">
          <p className="text-2xl font-bold text-red-700">{failed}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Failed</p>
        </div>
      </div>

      {/* First-piece reminder */}
      {jobs.some(j => j.status === 'IN_PROGRESS') && myInspections.filter((i: any) => i.inspectionType === 'FIRST_PIECE' && i.status === 'PENDING').length === 0 && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <ShieldCheck className="h-5 w-5 text-amber-800 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold text-amber-800 text-sm">First Piece Inspection</p>
            <p className="text-amber-800 text-sm mt-0.5">
              Before running full production, request a First Piece inspection for your active job.
            </p>
            <button
              className="mt-2 flex h-12 items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-transparent px-4 text-sm font-semibold text-amber-800 hover:bg-amber-50 transition-colors"
              onClick={() => setRequestOpen(true)}
            >
              Request First Piece
            </button>
          </div>
        </div>
      )}

      {/* Inspections list */}
      {isLoading && (
        <div className="flex flex-col items-center py-10 gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-border border-t-primary" />
          <p className="text-muted-foreground text-sm">Loading inspections…</p>
        </div>
      )}

      {!isLoading && loadFailed && (
        <LoadError what="inspections" onRetry={retry} retrying={inspFetching || jobsFetching} />
      )}

      {!isLoading && !loadFailed && myInspections.length === 0 && (
        <div className="rounded-2xl border border-border bg-card p-10 text-center">
          <div className="h-16 w-16 rounded-full bg-card flex items-center justify-center mx-auto mb-4">
            <ShieldCheck className="h-8 w-8 text-muted-foreground" />
          </div>
          <p className="text-lg font-semibold text-foreground">No inspections yet</p>
          <p className="text-muted-foreground mt-1 text-sm">
            Request a first piece or in-process inspection from your Quality team.
          </p>
          <button
            className="mt-4 flex h-12 items-center justify-center gap-2 rounded-2xl bg-blue-600 px-6 text-base font-bold text-white hover:bg-blue-700 transition-colors mx-auto"
            onClick={() => setRequestOpen(true)}
          >
            <Plus className="h-4 w-4" /> Request Inspection
          </button>
        </div>
      )}

      {myInspections.length > 0 && (
        <div className="space-y-3">
          {myInspections.map((ins: any) => {
            const isExpanded = expandedId === ins.id
            const statusStyle = STATUS_STYLES[ins.status] ?? 'bg-muted text-muted-foreground'
            return (
              <div key={ins.id} className="rounded-2xl border border-border bg-card overflow-hidden">
                <button
                  className="w-full flex items-center justify-between p-4 text-left"
                  onClick={() => setExpandedId(isExpanded ? null : ins.id)}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <FileText className="h-4 w-4 text-blue-700 shrink-0" />
                      <span className="font-mono font-semibold text-foreground">
                        {ins.inspectionNo ?? ins.id.slice(0, 8)}
                      </span>
                      <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-bold', statusStyle)}>
                        {ins.status}
                      </span>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {TYPE_LABELS[ins.inspectionType] ?? ins.inspectionType}
                      {ins.inspectedAt && <span className="ml-3">{format(new Date(ins.inspectedAt), 'dd MMM, HH:mm')}</span>}
                    </p>
                  </div>
                  {isExpanded
                    ? <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0" />
                    : <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />}
                </button>

                {isExpanded && (
                  <div className="border-t border-border bg-card px-4 py-3 text-sm space-y-1.5">
                    {ins.result && <p className="text-muted-foreground">Result: <span className="text-foreground font-medium">{ins.result}</span></p>}
                    {ins.remarks && <p className="text-muted-foreground">Remarks: <span className="text-foreground">{ins.remarks}</span></p>}
                    {ins.status === 'FAIL' && (
                      <p className="text-red-700 font-medium">Action required — stop production and notify your supervisor.</p>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Quality info footer */}
      <div className="flex items-start gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-4">
        <ShieldCheck className="h-5 w-5 text-blue-700 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-blue-700 text-sm">Quality is everyone's responsibility</p>
          <p className="text-blue-700 text-sm mt-0.5">
            If a first piece fails inspection, stop production immediately and wait for disposition from your Quality Inspector.
          </p>
        </div>
      </div>

      <RequestInspectionModal open={requestOpen} onClose={() => setRequestOpen(false)} jobs={jobs} />
    </div>
  )
}
