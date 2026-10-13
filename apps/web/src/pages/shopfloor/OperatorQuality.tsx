import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  ShieldCheck, AlertCircle, CheckCircle2, Clock, Plus, ChevronDown, ChevronUp, FileText,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadError } from '@/components/shopfloor/LoadError'
import { Modal } from '@/components/shared/Modal'
import { qualityApi, shopfloorApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'

const STATUS_STYLES: Record<string, string> = {
  PENDING:  'bg-amber-100 text-amber-700',
  PASS:     'bg-emerald-100 text-emerald-700',
  FAIL:     'bg-red-100 text-red-700',
  APPROVED: 'bg-blue-100 text-blue-700',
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
    onError: (err: any) => setError(err?.response?.data?.message ?? 'Failed to create inspection request'),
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
          <label className="text-sm font-medium text-foreground block mb-1.5">Job Card</label>
          <select
            className="w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm"
            value={form.jobCardId}
            onChange={e => setForm(f => ({ ...f, jobCardId: e.target.value }))}
          >
            <option value="">Select job card…</option>
            {jobs.map(j => (
              <option key={j.id} value={j.id}>{j.jcNo} — {j.itemName}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-sm font-medium text-foreground block mb-1.5">Inspection Type</label>
          <select
            className="w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm"
            value={form.inspectionType}
            onChange={e => setForm(f => ({ ...f, inspectionType: e.target.value }))}
          >
            <option value="FIRST_PIECE">First Piece</option>
            <option value="IN_PROCESS">In-Process</option>
            <option value="FINAL">Final</option>
          </select>
        </div>
        <div>
          <label className="text-sm font-medium text-foreground block mb-1.5">Notes (optional)</label>
          <textarea
            rows={2}
            className="w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm"
            placeholder="Describe what needs to be checked…"
            value={form.notes}
            onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button type="submit" className="w-full" size="lg" disabled={mutation.isPending}>
          {mutation.isPending ? 'Submitting…' : 'Request Inspection'}
        </Button>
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
    <div className="min-h-screen bg-slate-50 p-4 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-foreground">Quality</h1>
          <p className="text-sm text-muted-foreground">Inspections for your jobs</p>
        </div>
        <Button onClick={() => setRequestOpen(true)} className="gap-2">
          <Plus className="h-4 w-4" />
          Request
        </Button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl bg-white border shadow-sm p-3 text-center">
          <Clock className="h-5 w-5 text-amber-500 mx-auto mb-1" />
          <p className="text-2xl font-bold text-amber-600">{pending}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Pending</p>
        </div>
        <div className="rounded-xl bg-white border shadow-sm p-3 text-center">
          <CheckCircle2 className="h-5 w-5 text-emerald-500 mx-auto mb-1" />
          <p className="text-2xl font-bold text-emerald-600">{passed}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Passed</p>
        </div>
        <div className="rounded-xl bg-white border shadow-sm p-3 text-center">
          <AlertCircle className="h-5 w-5 text-red-500 mx-auto mb-1" />
          <p className="text-2xl font-bold text-red-600">{failed}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Failed</p>
        </div>
      </div>

      {/* First-piece reminder */}
      {jobs.some(j => j.status === 'IN_PROGRESS') && myInspections.filter((i: any) => i.inspectionType === 'FIRST_PIECE' && i.status === 'PENDING').length === 0 && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 flex items-start gap-3">
          <ShieldCheck className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-amber-900 text-sm">First Piece Inspection</p>
            <p className="text-amber-700 text-sm mt-0.5">
              Before running full production, request a First Piece inspection for your active job.
            </p>
            <Button size="sm" variant="outline" className="mt-2 border-amber-300 text-amber-800 hover:bg-amber-100" onClick={() => setRequestOpen(true)}>
              Request First Piece
            </Button>
          </div>
        </div>
      )}

      {/* Inspections list */}
      {isLoading && (
        <div className="text-center py-10 text-muted-foreground">Loading inspections…</div>
      )}

      {!isLoading && loadFailed && (
        <LoadError what="inspections" onRetry={retry} retrying={inspFetching || jobsFetching} />
      )}

      {!isLoading && !loadFailed && myInspections.length === 0 && (
        <div className="rounded-xl bg-white border shadow-sm p-10 text-center">
          <ShieldCheck className="h-14 w-14 text-slate-300 mx-auto mb-4" />
          <p className="text-lg font-semibold text-foreground">No inspections yet</p>
          <p className="text-muted-foreground mt-1 text-sm">
            Request a first piece or in-process inspection from your Quality team.
          </p>
          <Button className="mt-4" onClick={() => setRequestOpen(true)}>
            <Plus className="mr-2 h-4 w-4" /> Request Inspection
          </Button>
        </div>
      )}

      {myInspections.length > 0 && (
        <div className="space-y-3">
          {myInspections.map((ins: any) => {
            const isExpanded = expandedId === ins.id
            const statusStyle = STATUS_STYLES[ins.status] ?? 'bg-slate-100 text-slate-600'
            return (
              <div key={ins.id} className="rounded-xl bg-white border shadow-sm overflow-hidden">
                <button
                  className="w-full flex items-center justify-between p-4 text-left"
                  onClick={() => setExpandedId(isExpanded ? null : ins.id)}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <FileText className="h-4 w-4 text-blue-500 shrink-0" />
                      <span className="font-mono font-semibold text-foreground">
                        {ins.inspectionNo ?? ins.id.slice(0, 8)}
                      </span>
                      <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', statusStyle)}>
                        {ins.status}
                      </span>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {TYPE_LABELS[ins.inspectionType] ?? ins.inspectionType}
                      {ins.inspectedAt && <span className="ml-3">{format(new Date(ins.inspectedAt), 'dd MMM, HH:mm')}</span>}
                    </p>
                  </div>
                  {isExpanded ? <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0" /> : <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />}
                </button>

                {isExpanded && (
                  <div className="border-t px-4 py-3 bg-slate-50 text-sm space-y-1.5">
                    {ins.result && <p className="text-muted-foreground">Result: <span className="text-foreground font-medium">{ins.result}</span></p>}
                    {ins.remarks && <p className="text-muted-foreground">Remarks: <span className="text-foreground">{ins.remarks}</span></p>}
                    {ins.status === 'FAIL' && (
                      <p className="text-red-600 font-medium">Action required — stop production and notify your supervisor.</p>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Quality info */}
      <div className="rounded-xl bg-white border shadow-sm p-4 flex items-start gap-3">
        <ShieldCheck className="h-5 w-5 text-primary shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-foreground text-sm">Quality is everyone's responsibility</p>
          <p className="text-muted-foreground text-sm mt-0.5">
            If a first piece fails inspection, stop production immediately and wait for disposition from your Quality Inspector.
          </p>
        </div>
      </div>

      <RequestInspectionModal open={requestOpen} onClose={() => setRequestOpen(false)} jobs={jobs} />
    </div>
  )
}
