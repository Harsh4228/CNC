// Operator asks stores for material: 1) which job  2) which material (the job's BOM first, then the materials
// master)  3) how much and why. The request goes to Stores → Material Requests, where it is issued or rejected.
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, Cpu, Package, Search, Send } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi, storesApi } from '@/lib/api'
import { cn, isPieceUnit } from '@/lib/utils'
import { errMsg } from '@/components/shopfloor/task/taskUi'
import type { TaskSummary } from '@/types/production'
import { REQUEST_REASONS, type MaterialRequestReason, type RequestMaterialOption } from '@/types/materialRequests'
import { StockText, qtyText } from './materialRequestUi'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Open with this job already chosen (e.g. from the job screen) */
  taskId?: string | null
}

type Step = 'job' | 'material' | 'details'

export function RequestMaterialDialog({ open, onOpenChange, taskId: presetTaskId }: Props) {
  const qc = useQueryClient()
  const [step, setStep] = useState<Step>('job')
  const [task, setTask] = useState<TaskSummary | null>(null)
  const [material, setMaterial] = useState<RequestMaterialOption | null>(null)
  const [search, setSearch] = useState('')
  const [qty, setQty] = useState('')
  const [reason, setReason] = useState<MaterialRequestReason | null>(null)
  const [notes, setNotes] = useState('')

  // The operator's own jobs (not the ones still to take)
  const { data: queue, isLoading: loadingJobs } = useQuery({
    queryKey: ['my-queue'],
    queryFn: () => shopfloorApi.getMyQueue(),
    enabled: open,
  })
  const jobs = useMemo(
    () => (queue?.machines ?? []).flatMap((m) => m.tasks).filter((t) => !t.isExternal && t.status !== 'DONE' && t.status !== 'CANCELLED'),
    [queue],
  )

  const { data: options, isFetching: loadingMaterials } = useQuery({
    queryKey: ['request-materials', task?.id, search],
    queryFn: () => storesApi.getRequestMaterials({ taskId: task?.id, search: search || undefined }),
    enabled: open && !!task,
    staleTime: 15_000,
  })

  // Fresh form each time it opens; a preset job skips step 1
  useEffect(() => {
    if (!open) return
    setMaterial(null); setSearch(''); setQty(''); setReason(null); setNotes('')
    setTask(null); setStep('job')
  }, [open])
  useEffect(() => {
    if (open && presetTaskId && !task) {
      const t = jobs.find((j) => j.id === presetTaskId)
      if (t) { setTask(t); setStep('material') }
    }
  }, [open, presetTaskId, jobs, task])

  const pickMaterial = (m: RequestMaterialOption) => {
    setMaterial(m)
    if (m.suggestedQty && m.suggestedQty > 0) setQty(String(m.suggestedQty))
    setStep('details')
  }

  const qtyNum = Number(qty)
  const whole = isPieceUnit(material?.unit)
  const qtyError = !qty ? null
    : !(qtyNum > 0) ? 'Enter a quantity above 0'
    : whole && !Number.isInteger(qtyNum) ? `${material?.unit} must be a whole number`
    : null
  const canSend = !!task && !!material && qtyNum > 0 && !qtyError && !!reason && (reason !== 'OTHER' || notes.trim().length > 0)

  const send = useMutation({
    mutationFn: () => storesApi.createMaterialRequest({ taskId: task!.id, materialId: material!.id, qty: qtyNum, reason: reason!, notes: notes.trim() || undefined }),
    onSuccess: (r) => {
      toast({ title: `Request ${r.requestNo} sent`, description: 'Stores will issue it — you can see the status on the Material tab.' })
      void qc.invalidateQueries({ queryKey: ['material-requests'] })
      void qc.invalidateQueries({ queryKey: ['material-request-summary'] })
      onOpenChange(false)
    },
    onError: (e) => toast({ title: 'Could not send the request', description: errMsg(e), variant: 'destructive' }),
  })

  const stepNo = step === 'job' ? 1 : step === 'material' ? 2 : 3
  const back = () => setStep(step === 'details' ? 'material' : 'job')

  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" title="Request material"
      description={`Step ${stepNo} of 3 — ${step === 'job' ? 'which job is it for?' : step === 'material' ? 'which material?' : 'how much and why?'}`}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          {step !== 'job' ? (
            <Button variant="outline" className="h-12 px-4" onClick={back}><ArrowLeft className="mr-1.5 h-4 w-4" />Back</Button>
          ) : <span />}
          {step === 'details' && (
            <Button className="h-12 px-6 text-base" disabled={!canSend || send.isPending} onClick={() => send.mutate()}>
              <Send className="mr-2 h-4 w-4" />{send.isPending ? 'Sending…' : 'Send to stores'}
            </Button>
          )}
        </div>
      }>
      {/* Progress dots */}
      <div className="mb-4 flex gap-1.5">
        {[1, 2, 3].map((n) => <span key={n} className={cn('h-1.5 flex-1 rounded-full', n <= stepNo ? 'bg-primary' : 'bg-slate-200')} />)}
      </div>

      {/* Chosen so far */}
      {step !== 'job' && task && (
        <button type="button" onClick={() => setStep('job')} className="mb-3 flex w-full items-center gap-3 rounded-lg border bg-slate-50 px-3 py-2 text-left text-sm hover:bg-slate-100">
          <Cpu className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate"><b>{task.woNo}</b> · {task.itemName ?? task.itemCode} · Op {task.sequence} {task.operationName ?? ''}</span>
          <span className="text-xs font-semibold text-primary">Change</span>
        </button>
      )}

      {/* 1 — Job */}
      {step === 'job' && (
        loadingJobs ? <MachineLoader label="Loading your jobs..." size="sm" />
        : jobs.length === 0 ? (
          <div className="rounded-xl border border-dashed p-8 text-center">
            <Package className="mx-auto mb-2 h-10 w-10 text-slate-300" />
            <p className="font-semibold">You have no jobs right now</p>
            <p className="mt-1 text-sm text-muted-foreground">Take a job on the Jobs tab first — material is requested for a job.</p>
          </div>
        ) : (
          <div className="grid max-h-[55vh] gap-2 overflow-y-auto sm:grid-cols-2">
            {jobs.map((t) => (
              <button key={t.id} type="button" onClick={() => { setTask(t); setMaterial(null); setStep('material') }}
                className={cn('rounded-xl border-2 p-3 text-left transition-colors hover:border-primary/60',
                  task?.id === t.id ? 'border-primary bg-primary/5' : 'border-slate-200 bg-white')}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold">{t.woNo}</span>
                  <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold',
                    t.status === 'IN_PROGRESS' ? 'bg-emerald-100 text-emerald-800' : t.status === 'PAUSED' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700')}>
                    {t.status === 'IN_PROGRESS' ? 'Running' : t.status === 'PAUSED' ? 'Paused' : 'Not started'}
                  </span>
                </div>
                <p className="mt-1 truncate font-semibold">{t.itemName ?? t.itemCode}</p>
                <p className="truncate text-sm text-muted-foreground">Op {t.sequence} · {t.operationName ?? '—'}{t.machine?.code ? ` · ${t.machine.code}` : ''}</p>
              </button>
            ))}
          </div>
        )
      )}

      {/* 2 — Material */}
      {step === 'material' && (
        <div className="space-y-4">
          {!!options?.forJob.length && !search && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Material for this job</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {options.forJob.map((m) => <MaterialCard key={m.id} m={m} selected={material?.id === m.id} onPick={pickMaterial} />)}
              </div>
            </div>
          )}
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {options?.forJob.length && !search ? 'Other materials' : 'Materials'}
            </p>
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search material name or code…"
                className="h-11 w-full rounded-xl border-2 bg-white pl-9 pr-3 text-base outline-none focus:border-primary" />
            </div>
            {loadingMaterials && !options ? <MachineLoader label="Loading materials..." size="sm" />
              : (options?.others.length ?? 0) === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No material matches “{search}”.</p>
              : (
                <div className="grid max-h-[40vh] gap-2 overflow-y-auto sm:grid-cols-2">
                  {options!.others.map((m) => <MaterialCard key={m.id} m={m} selected={material?.id === m.id} onPick={pickMaterial} />)}
                </div>
              )}
          </div>
        </div>
      )}

      {/* 3 — Quantity and reason */}
      {step === 'details' && material && (
        <div className="space-y-5">
          <button type="button" onClick={() => setStep('material')} className="flex w-full items-center gap-3 rounded-lg border bg-slate-50 px-3 py-2 text-left text-sm hover:bg-slate-100">
            <Package className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate"><b>{material.name}</b> <span className="font-mono text-muted-foreground">{material.code}</span></span>
            <span className="text-xs font-semibold text-primary">Change</span>
          </button>

          <div>
            <label htmlFor="mr-qty" className="mb-1.5 block text-sm font-semibold">Quantity</label>
            <div className="flex items-stretch gap-2">
              <div className="relative flex-1">
                <input id="mr-qty" type="number" inputMode="decimal" min={0} step={whole ? 1 : 'any'} value={qty} onChange={(e) => setQty(e.target.value)} autoFocus
                  className="h-14 w-full rounded-xl border-2 bg-white px-4 pr-16 text-2xl font-bold tabular-nums outline-none focus:border-primary" placeholder="0" />
                <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 font-semibold text-muted-foreground">{material.unit}</span>
              </div>
              {!!material.suggestedQty && Number(qty) !== material.suggestedQty && (
                <Button type="button" variant="outline" className="h-14 shrink-0 px-3 text-sm" onClick={() => setQty(String(material.suggestedQty))}>
                  Job needs<br />{qtyText(material.suggestedQty, material.unit)}
                </Button>
              )}
            </div>
            <p className="mt-1.5 text-sm">
              {qtyError ? <span className="text-red-600">{qtyError}</span>
                : <><StockText available={material.available} need={qtyNum || undefined} unit={material.unit} />
                  {qtyNum > Number(material.available) && Number(material.available) > 0 && <span className="text-amber-700"> — stores may issue less</span>}</>}
            </p>
          </div>

          <div>
            <p className="mb-1.5 text-sm font-semibold">Why do you need it?</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {REQUEST_REASONS.map((r) => (
                <button key={r.value} type="button" onClick={() => setReason(r.value)}
                  className={cn('flex items-start gap-2 rounded-xl border-2 p-3 text-left transition-colors',
                    reason === r.value ? 'border-primary bg-primary/5' : 'border-slate-200 bg-white hover:border-slate-300')}>
                  <span className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2',
                    reason === r.value ? 'border-primary bg-primary text-primary-foreground' : 'border-slate-300')}>
                    {reason === r.value && <Check className="h-3 w-3" />}
                  </span>
                  <span><span className="block font-semibold">{r.label}</span><span className="block text-xs text-muted-foreground">{r.hint}</span></span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="mr-notes" className="mb-1.5 block text-sm font-semibold">
              Note for stores {reason === 'OTHER' ? <span className="text-red-600">*</span> : <span className="font-normal text-muted-foreground">(optional)</span>}
            </label>
            <Textarea id="mr-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. size, length, urgent before lunch…" />
          </div>
        </div>
      )}
    </Modal>
  )
}

function MaterialCard({ m, selected, onPick }: { m: RequestMaterialOption; selected: boolean; onPick: (m: RequestMaterialOption) => void }) {
  return (
    <button type="button" onClick={() => onPick(m)}
      className={cn('rounded-xl border-2 p-3 text-left transition-colors hover:border-primary/60',
        selected ? 'border-primary bg-primary/5' : 'border-slate-200 bg-white')}>
      <p className="truncate font-semibold">{m.name}</p>
      <p className="truncate font-mono text-xs text-muted-foreground">{m.code} · {m.materialType.replace(/_/g, ' ').toLowerCase()}</p>
      <p className="mt-1 text-sm">
        <StockText available={m.available} need={m.suggestedQty} unit={m.unit} />
        {!!m.suggestedQty && <span className="text-muted-foreground"> · job needs {qtyText(m.suggestedQty, m.unit)}</span>}
      </p>
    </button>
  )
}
