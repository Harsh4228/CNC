import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  ShieldCheck, AlertCircle, CheckCircle2, Clock, Plus, ChevronDown, ChevronUp, FileText,
} from 'lucide-react'
import { LoadError } from '@/components/shopfloor/LoadError'
import { Modal } from '@/components/shared/Modal'
import { qualityApi, shopfloorApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'

const STATUS_STYLES: Record<string, string> = {
  PENDING:  'bg-amber-500/20 text-amber-300',
  PASS:     'bg-emerald-500/20 text-emerald-300',
  FAIL:     'bg-red-500/20 text-red-300',
  APPROVED: 'bg-emerald-500/20 text-emerald-300',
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
          <label className="text-sm font-semibold text-slate-300 block mb-1.5">Job Card</label>
          <select
            className="w-full rounded-xl border border-white/10 bg-white/10 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
            value={form.jobCardId}
            onChange={e => setForm(f => ({ ...f, jobCardId: e.target.value }))}
          >
            <option value="" className="bg-slate-800">Select job card…</option>
            {jobs.map(j => (
              <option key={j.id} value={j.id} className="bg-slate-800">{j.jcNo} — {j.itemName}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-sm font-semibold text-slate-300 block mb-1.5">Inspection Type</label>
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
                    : 'border-white/10 bg-white/5 text-slate-300 hover:border-blue-500/50'
                )}
              >
                {TYPE_LABELS[t]}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="text-sm font-semibold text-slate-300 block mb-1.5">Notes (optional)</label>
          <textarea
            rows={2}
            className="w-full rounded-xl border border-white/10 bg-white/10 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
            placeholder="Describe what needs to be checked…"
            value={form.notes}
            onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
          />
        </div>
        {error && (
          <div className="flex items-start gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm">
            <AlertCircle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
            <p className="text-red-300">{error}</p>
          </div>
        )}
        <button
          type="submit"
          disabled={mutation.isPending}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-base font-bold text-white hover:bg-emerald-500 transition-colors disabled:opacity-60"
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
    <div className="min-h-screen bg-[#0f172a] p-4 space-y-5 pb-20">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-slate-500">QUALITY</p>
          <p className="text-2xl font-bold text-white">Quality</p>
          <p className="text-slate-400 text-sm">Inspections for your jobs</p>
        </div>
        <button
          onClick={() => setRequestOpen(true)}
          className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 text-base font-bold text-white hover:bg-blue-500 transition-colors"
        >
          <ShieldCheck className="h-5 w-5" />
          Request
        </button>
      </div>

      {/* Summary stat boxes */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-2xl bg-white/5 border border-white/10 p-4 text-center">
          <p className="text-2xl font-bold text-amber-400">{pending}</p>
          <p className="text-xs text-slate-500 mt-0.5">Pending</p>
        </div>
        <div className="rounded-2xl bg-white/5 border border-white/10 p-4 text-center">
          <p className="text-2xl font-bold text-emerald-400">{passed}</p>
          <p className="text-xs text-slate-500 mt-0.5">Passed</p>
        </div>
        <div className="rounded-2xl bg-white/5 border border-white/10 p-4 text-center">
          <p className="text-2xl font-bold text-red-400">{failed}</p>
          <p className="text-xs text-slate-500 mt-0.5">Failed</p>
        </div>
      </div>

      {/* First-piece reminder */}
      {jobs.some(j => j.status === 'IN_PROGRESS') && myInspections.filter((i: any) => i.inspectionType === 'FIRST_PIECE' && i.status === 'PENDING').length === 0 && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
          <ShieldCheck className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold text-amber-300 text-sm">First Piece Inspection</p>
            <p className="text-amber-400/80 text-sm mt-0.5">
              Before running full production, request a First Piece inspection for your active job.
            </p>
            <button
              className="mt-2 flex h-8 items-center justify-center gap-1.5 rounded-xl border border-amber-500/50 bg-transparent px-4 text-xs font-semibold text-amber-300 hover:bg-amber-500/10 transition-colors"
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
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-600 border-t-emerald-400" />
          <p className="text-slate-400 text-sm">Loading inspections…</p>
        </div>
      )}

      {!isLoading && loadFailed && (
        <LoadError what="inspections" onRetry={retry} retrying={inspFetching || jobsFetching} />
      )}

      {!isLoading && !loadFailed && myInspections.length === 0 && (
        <div className="rounded-2xl border border-white/10 bg-white/5 p-10 text-center">
          <div className="h-16 w-16 rounded-full bg-white/5 flex items-center justify-center mx-auto mb-4">
            <ShieldCheck className="h-8 w-8 text-slate-500" />
          </div>
          <p className="text-lg font-semibold text-white">No inspections yet</p>
          <p className="text-slate-400 mt-1 text-sm">
            Request a first piece or in-process inspection from your Quality team.
          </p>
          <button
            className="mt-4 flex h-12 items-center justify-center gap-2 rounded-2xl bg-blue-600 px-6 text-base font-bold text-white hover:bg-blue-500 transition-colors mx-auto"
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
            const statusStyle = STATUS_STYLES[ins.status] ?? 'bg-slate-500/20 text-slate-400'
            return (
              <div key={ins.id} className="rounded-2xl border border-white/10 bg-white/5 overflow-hidden">
                <button
                  className="w-full flex items-center justify-between p-4 text-left"
                  onClick={() => setExpandedId(isExpanded ? null : ins.id)}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <FileText className="h-4 w-4 text-blue-400 shrink-0" />
                      <span className="font-mono font-semibold text-white">
                        {ins.inspectionNo ?? ins.id.slice(0, 8)}
                      </span>
                      <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-bold', statusStyle)}>
                        {ins.status}
                      </span>
                    </div>
                    <p className="text-sm text-slate-400">
                      {TYPE_LABELS[ins.inspectionType] ?? ins.inspectionType}
                      {ins.inspectedAt && <span className="ml-3">{format(new Date(ins.inspectedAt), 'dd MMM, HH:mm')}</span>}
                    </p>
                  </div>
                  {isExpanded
                    ? <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" />
                    : <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />}
                </button>

                {isExpanded && (
                  <div className="border-t border-white/10 bg-white/5 px-4 py-3 text-sm space-y-1.5">
                    {ins.result && <p className="text-slate-400">Result: <span className="text-white font-medium">{ins.result}</span></p>}
                    {ins.remarks && <p className="text-slate-400">Remarks: <span className="text-white">{ins.remarks}</span></p>}
                    {ins.status === 'FAIL' && (
                      <p className="text-red-400 font-medium">Action required — stop production and notify your supervisor.</p>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Quality info footer */}
      <div className="flex items-start gap-3 rounded-2xl border border-blue-500/30 bg-blue-500/10 p-4">
        <ShieldCheck className="h-5 w-5 text-blue-400 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-blue-300 text-sm">Quality is everyone's responsibility</p>
          <p className="text-blue-400/80 text-sm mt-0.5">
            If a first piece fails inspection, stop production immediately and wait for disposition from your Quality Inspector.
          </p>
        </div>
      </div>

      <RequestInspectionModal open={requestOpen} onClose={() => setRequestOpen(false)} jobs={jobs} />
    </div>
  )
}
