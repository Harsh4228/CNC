import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  Package, AlertTriangle, CheckCircle2, Clock, ChevronDown, ChevronUp, Plus,
} from 'lucide-react'
import { LoadError } from '@/components/shopfloor/LoadError'
import { Modal } from '@/components/shared/Modal'
import { storesApi, shopfloorApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    ISSUED:   'bg-blue-500/20 text-blue-300',
    RETURNED: 'bg-slate-500/20 text-slate-400',
    PARTIAL:  'bg-amber-500/20 text-amber-300',
  }
  return (
    <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-bold', map[status] ?? 'bg-slate-500/20 text-slate-400')}>
      {status}
    </span>
  )
}

function RequestMaterialModal({ open, onClose, jobs }: { open: boolean; onClose: () => void; jobs: any[] }) {
  const qc = useQueryClient()
  const { user } = useAuth()
  const [form, setForm] = useState({ jobCardId: '', materialId: '', quantity: '', notes: '' })
  const [error, setError] = useState('')

  const mutation = useMutation({
    mutationFn: (data: unknown) => storesApi.issueMaterial(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['my-material-issues'] })
      onClose()
      setForm({ jobCardId: '', materialId: '', quantity: '', notes: '' })
      setError('')
    },
    onError: (err: any) => setError(err?.response?.data?.message ?? 'Failed to request material'),
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.jobCardId || !form.materialId || !form.quantity) {
      setError('Job Card, Material ID, and Quantity are required')
      return
    }
    mutation.mutate({
      jobCardId: form.jobCardId,
      materialId: form.materialId,
      quantity: Number(form.quantity),
      issuedTo: user?.id,
      notes: form.notes,
    })
  }

  return (
    <Modal open={open} onOpenChange={onClose} title="Request Material from Stores" size="md">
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
          <label className="text-sm font-semibold text-slate-300 block mb-1.5">Material ID / Code</label>
          <input
            type="text"
            className="w-full rounded-xl border border-white/10 bg-white/10 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
            placeholder="Enter material ID or code"
            value={form.materialId}
            onChange={e => setForm(f => ({ ...f, materialId: e.target.value }))}
          />
        </div>
        <div>
          <label className="text-sm font-semibold text-slate-300 block mb-1.5">Quantity</label>
          <input
            type="number"
            min="0.001"
            step="any"
            className="w-full rounded-xl border border-white/10 bg-white/10 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
            placeholder="0"
            value={form.quantity}
            onChange={e => setForm(f => ({ ...f, quantity: e.target.value }))}
          />
        </div>
        <div>
          <label className="text-sm font-semibold text-slate-300 block mb-1.5">Notes (optional)</label>
          <textarea
            rows={2}
            className="w-full rounded-xl border border-white/10 bg-white/10 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
            placeholder="Any special instructions…"
            value={form.notes}
            onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
          />
        </div>
        {error && (
          <div className="flex items-start gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm">
            <AlertTriangle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
            <p className="text-red-300">{error}</p>
          </div>
        )}
        <button
          type="submit"
          disabled={mutation.isPending}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-base font-bold text-white hover:bg-emerald-500 transition-colors disabled:opacity-60"
        >
          {mutation.isPending ? 'Submitting…' : 'Submit Request'}
        </button>
      </form>
    </Modal>
  )
}

export default function OperatorMaterial() {
  const { data: myJobs, isError: jobsFailed, refetch: refetchJobs, isFetching: jobsFetching } = useQuery({
    queryKey: ['my-jobs'],
    queryFn: shopfloorApi.getMyJobs,
    refetchInterval: 60000,
  })

  const { data: allIssues, isLoading, isError: issuesFailed, refetch: refetchIssues, isFetching: issuesFetching } = useQuery({
    queryKey: ['my-material-issues'],
    queryFn: () => storesApi.getMaterialIssues({ limit: 50 }),
    refetchInterval: 60000,
  })
  // Either list missing → "no material issues" would be a false empty state
  const loadFailed = (issuesFailed && !allIssues) || (jobsFailed && !myJobs)
  const retry = () => { if (issuesFailed) void refetchIssues(); if (jobsFailed) void refetchJobs() }

  const [requestOpen, setRequestOpen] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const jobs: any[] = myJobs || []
  const issues: any[] = (allIssues?.items ?? allIssues) || []

  const jobIds = new Set(jobs.map(j => j.id))
  const myIssues = issues.filter((iss: any) => iss.jobCardId && jobIds.has(iss.jobCardId))

  return (
    <div className="min-h-screen bg-[#0f172a] p-4 space-y-5 pb-20">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-slate-500">MATERIAL</p>
          <p className="text-2xl font-bold text-white">Material Issued</p>
          <p className="text-slate-400 text-sm">Material issued to your active jobs</p>
        </div>
        <button
          onClick={() => setRequestOpen(true)}
          className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 text-base font-bold text-white hover:bg-emerald-500 transition-colors"
        >
          <Package className="h-5 w-5" />
          Request
        </button>
      </div>

      {/* Summary stat boxes */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-2xl bg-white/5 border border-white/10 p-4 text-center">
          <p className="text-2xl font-bold text-blue-400">{myIssues.length}</p>
          <p className="text-xs text-slate-500 mt-0.5">Issues</p>
        </div>
        <div className="rounded-2xl bg-white/5 border border-white/10 p-4 text-center">
          <p className="text-2xl font-bold text-amber-400">
            {myIssues.filter((i: any) => i.status === 'ISSUED').length}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Active</p>
        </div>
        <div className="rounded-2xl bg-white/5 border border-white/10 p-4 text-center">
          <p className="text-2xl font-bold text-emerald-400">
            {myIssues.filter((i: any) => i.status === 'RETURNED').length}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Returned</p>
        </div>
      </div>

      {/* Issues list */}
      {isLoading && (
        <div className="flex flex-col items-center py-10 gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-600 border-t-emerald-400" />
          <p className="text-slate-400 text-sm">Loading material issues…</p>
        </div>
      )}

      {!isLoading && loadFailed && (
        <LoadError what="material issues" onRetry={retry} retrying={issuesFetching || jobsFetching} />
      )}

      {!isLoading && !loadFailed && myIssues.length === 0 && (
        <div className="rounded-2xl border border-white/10 bg-white/5 p-10 text-center">
          <div className="h-16 w-16 rounded-full bg-white/5 flex items-center justify-center mx-auto mb-4">
            <Package className="h-8 w-8 text-slate-500" />
          </div>
          <p className="text-lg font-semibold text-white">No material issues</p>
          <p className="text-slate-400 mt-1 text-sm">No material has been issued to your current jobs.</p>
          <button
            className="mt-4 flex h-12 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-6 text-base font-bold text-white hover:bg-emerald-500 transition-colors mx-auto"
            onClick={() => setRequestOpen(true)}
          >
            <Plus className="h-4 w-4" /> Request Material
          </button>
        </div>
      )}

      {myIssues.length > 0 && (
        <div className="space-y-3">
          {myIssues.map((iss: any) => {
            const isExpanded = expandedId === iss.id
            return (
              <div key={iss.id} className="rounded-2xl border border-white/10 bg-white/5 overflow-hidden">
                <button
                  className="w-full flex items-center justify-between p-4 text-left"
                  onClick={() => setExpandedId(isExpanded ? null : iss.id)}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <Package className="h-4 w-4 text-blue-400 shrink-0" />
                      <span className="font-semibold text-white truncate">
                        {iss.materialName ?? iss.materialId ?? 'Material'}
                      </span>
                      <StatusBadge status={iss.status ?? 'ISSUED'} />
                    </div>
                    <p className="text-sm text-slate-400">
                      Qty: <span className="font-medium text-white">{iss.quantity ?? iss.qty} {iss.unit}</span>
                      {iss.issuedAt && <span className="ml-3">{format(new Date(iss.issuedAt), 'dd MMM, HH:mm')}</span>}
                    </p>
                  </div>
                  {isExpanded
                    ? <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" />
                    : <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />}
                </button>

                {isExpanded && (
                  <div className="border-t border-white/10 bg-white/5 px-4 py-3 text-sm space-y-1.5">
                    {iss.materialCode && <p className="text-slate-400">Code: <span className="text-white font-medium">{iss.materialCode}</span></p>}
                    {iss.lotNo && <p className="text-slate-400">Lot No: <span className="text-white font-medium">{iss.lotNo}</span></p>}
                    {iss.issuedByName && <p className="text-slate-400">Issued by: <span className="text-white font-medium">{iss.issuedByName}</span></p>}
                    {iss.notes && <p className="text-slate-400">Notes: <span className="text-white">{iss.notes}</span></p>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Stock notice */}
      <div className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
        <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-amber-300 text-sm">Need material urgently?</p>
          <p className="text-amber-400/80 text-sm mt-0.5">
            Use the Request button above to notify the stores team. For breakage or urgent shortages, inform your supervisor directly.
          </p>
        </div>
      </div>

      <RequestMaterialModal open={requestOpen} onClose={() => setRequestOpen(false)} jobs={jobs} />
    </div>
  )
}
