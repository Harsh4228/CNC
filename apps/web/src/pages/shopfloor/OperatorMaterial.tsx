import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  Package, AlertTriangle, CheckCircle2, Clock, ChevronDown, ChevronUp, Plus,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadError } from '@/components/shopfloor/LoadError'
import { Badge } from '@/components/ui/badge'
import { Modal } from '@/components/shared/Modal'
import { storesApi, shopfloorApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    ISSUED: 'bg-blue-100 text-blue-700',
    RETURNED: 'bg-slate-100 text-slate-600',
    PARTIAL: 'bg-amber-100 text-amber-700',
  }
  return (
    <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', map[status] ?? 'bg-slate-100 text-slate-600')}>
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
          <label className="text-sm font-medium text-foreground block mb-1.5">Material ID / Code</label>
          <input
            type="text"
            className="w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm"
            placeholder="Enter material ID or code"
            value={form.materialId}
            onChange={e => setForm(f => ({ ...f, materialId: e.target.value }))}
          />
        </div>
        <div>
          <label className="text-sm font-medium text-foreground block mb-1.5">Quantity</label>
          <input
            type="number"
            min="0.001"
            step="any"
            className="w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm"
            placeholder="0"
            value={form.quantity}
            onChange={e => setForm(f => ({ ...f, quantity: e.target.value }))}
          />
        </div>
        <div>
          <label className="text-sm font-medium text-foreground block mb-1.5">Notes (optional)</label>
          <textarea
            rows={2}
            className="w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm"
            placeholder="Any special instructions…"
            value={form.notes}
            onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button type="submit" className="w-full" size="lg" disabled={mutation.isPending}>
          {mutation.isPending ? 'Submitting…' : 'Submit Request'}
        </Button>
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
    <div className="min-h-screen bg-slate-50 p-4 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-foreground">Material</h1>
          <p className="text-sm text-muted-foreground">Material issued to your active jobs</p>
        </div>
        <Button onClick={() => setRequestOpen(true)} className="gap-2">
          <Plus className="h-4 w-4" />
          Request
        </Button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl bg-white border shadow-sm p-3 text-center">
          <Package className="h-5 w-5 text-blue-500 mx-auto mb-1" />
          <p className="text-2xl font-bold text-foreground">{myIssues.length}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Issues</p>
        </div>
        <div className="rounded-xl bg-white border shadow-sm p-3 text-center">
          <Clock className="h-5 w-5 text-amber-500 mx-auto mb-1" />
          <p className="text-2xl font-bold text-foreground">
            {myIssues.filter((i: any) => i.status === 'ISSUED').length}
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">Active</p>
        </div>
        <div className="rounded-xl bg-white border shadow-sm p-3 text-center">
          <CheckCircle2 className="h-5 w-5 text-emerald-500 mx-auto mb-1" />
          <p className="text-2xl font-bold text-foreground">
            {myIssues.filter((i: any) => i.status === 'RETURNED').length}
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">Returned</p>
        </div>
      </div>

      {/* Issues list */}
      {isLoading && (
        <div className="text-center py-10 text-muted-foreground">Loading material issues…</div>
      )}

      {!isLoading && loadFailed && (
        <LoadError what="material issues" onRetry={retry} retrying={issuesFetching || jobsFetching} />
      )}

      {!isLoading && !loadFailed && myIssues.length === 0 && (
        <div className="rounded-xl bg-white border shadow-sm p-10 text-center">
          <Package className="h-14 w-14 text-slate-300 mx-auto mb-4" />
          <p className="text-lg font-semibold text-foreground">No material issues</p>
          <p className="text-muted-foreground mt-1 text-sm">No material has been issued to your current jobs.</p>
          <Button className="mt-4" onClick={() => setRequestOpen(true)}>
            <Plus className="mr-2 h-4 w-4" /> Request Material
          </Button>
        </div>
      )}

      {myIssues.length > 0 && (
        <div className="space-y-3">
          {myIssues.map((iss: any) => {
            const isExpanded = expandedId === iss.id
            return (
              <div key={iss.id} className="rounded-xl bg-white border shadow-sm overflow-hidden">
                <button
                  className="w-full flex items-center justify-between p-4 text-left"
                  onClick={() => setExpandedId(isExpanded ? null : iss.id)}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <Package className="h-4 w-4 text-blue-500 shrink-0" />
                      <span className="font-semibold text-foreground truncate">
                        {iss.materialName ?? iss.materialId ?? 'Material'}
                      </span>
                      <StatusBadge status={iss.status ?? 'ISSUED'} />
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Qty: <span className="font-medium text-foreground">{iss.quantity ?? iss.qty} {iss.unit}</span>
                      {iss.issuedAt && <span className="ml-3">{format(new Date(iss.issuedAt), 'dd MMM, HH:mm')}</span>}
                    </p>
                  </div>
                  {isExpanded ? <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0" /> : <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />}
                </button>

                {isExpanded && (
                  <div className="border-t px-4 py-3 bg-slate-50 text-sm space-y-1.5">
                    {iss.materialCode && <p className="text-muted-foreground">Code: <span className="text-foreground font-medium">{iss.materialCode}</span></p>}
                    {iss.lotNo && <p className="text-muted-foreground">Lot No: <span className="text-foreground font-medium">{iss.lotNo}</span></p>}
                    {iss.issuedByName && <p className="text-muted-foreground">Issued by: <span className="text-foreground font-medium">{iss.issuedByName}</span></p>}
                    {iss.notes && <p className="text-muted-foreground">Notes: <span className="text-foreground">{iss.notes}</span></p>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Stock notice */}
      <div className="rounded-xl bg-white border shadow-sm p-4 flex items-start gap-3">
        <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-foreground text-sm">Need material urgently?</p>
          <p className="text-muted-foreground text-sm mt-0.5">
            Use the Request button above to notify the stores team. For breakage or urgent shortages, inform your supervisor directly.
          </p>
        </div>
      </div>

      <RequestMaterialModal open={requestOpen} onClose={() => setRequestOpen(false)} jobs={jobs} />
    </div>
  )
}
