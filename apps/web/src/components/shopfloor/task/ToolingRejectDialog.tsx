import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Minus, PackageMinus, Plus, Search } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi } from '@/lib/api'
import { useDebounce } from '@/hooks/useDebounce'
import { useT, type MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { ToolingOption, ToolingRejectReason } from '@/types/production'
import { errMsg } from './taskUi'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  taskId: string
}

const REASONS: [ToolingRejectReason, MessageKey][] = [
  ['Broken', 'toolReject.broken'], ['Worn out', 'toolReject.worn'], ['Chipped', 'toolReject.chipped'],
  ['Wrong grade', 'toolReject.wrongGrade'], ['Other', 'toolReject.other'],
]

/** The job screen's button icon */
export { PackageMinus as ToolingRejectIcon }

const keyOf = (o: Pick<ToolingOption, 'kind' | 'id'>) => `${o.kind}:${o.id}`
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `tr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`)

/**
 * Broken / worn-out tools and cutting inserts from the job screen: the step's tools first, a search for any other;
 * each count comes off the tool crib stock (api: shopfloor/toolingReject.ts, ledger type SCRAP).
 */
export function ToolingRejectDialog({ open, onOpenChange, taskId }: Props) {
  const t = useT()
  const qc = useQueryClient()
  const [qty, setQty] = useState<Record<string, { opt: ToolingOption; qty: number }>>({})
  const [reason, setReason] = useState<ToolingRejectReason | null>(null)
  const [note, setNote] = useState('')
  const [search, setSearch] = useState('')
  const [saveKey, setSaveKey] = useState(newKey)
  const q = useDebounce(search.trim(), 300)

  useEffect(() => {
    if (open) { setQty({}); setReason(null); setNote(''); setSearch(''); setSaveKey(newKey()) }
  }, [open])

  const stepQuery = useQuery({
    queryKey: ['task-tooling', taskId],
    queryFn: () => shopfloorApi.getTaskTooling(taskId),
    enabled: open,
  })
  const searchQuery = useQuery({
    queryKey: ['task-tooling', taskId, q],
    queryFn: () => shopfloorApi.getTaskTooling(taskId, q),
    enabled: open && q.length >= 2,
  })

  const step = useMemo(() => stepQuery.data?.step ?? [], [stepQuery.data])
  // Picked from a search: stay on the list after the search box changes
  const picked = Object.values(qty).filter((p) => p.qty > 0 && !step.some((s) => keyOf(s) === keyOf(p.opt))).map((p) => p.opt)
  const shown = new Set([...step, ...picked].map(keyOf))
  const results = q.length >= 2 ? (searchQuery.data?.results ?? []).filter((r) => !shown.has(keyOf(r))) : []

  const lines = Object.values(qty).filter((p) => p.qty > 0)
  const total = lines.reduce((s, p) => s + p.qty, 0)

  const bump = (opt: ToolingOption, d: number) => setQty((m) => {
    const cur = m[keyOf(opt)]?.qty ?? 0
    const next = Math.max(0, Math.min(cur + d, opt.stock, 999))
    return { ...m, [keyOf(opt)]: { opt, qty: next } }
  })

  const save = useMutation({
    mutationFn: () => shopfloorApi.rejectTooling(taskId, {
      lines: lines.map((p) => ({ kind: p.opt.kind, id: p.opt.id, qty: p.qty })),
      reason: reason as ToolingRejectReason,
      note: note.trim() || null,
    }, saveKey),
    onSuccess: (rows) => {
      toast({ title: t('toolReject.saved'), description: rows.map((r) => t('toolReject.left', { code: r.code, n: r.balance })).join(' · ') })
      void qc.invalidateQueries({ queryKey: ['task-tooling', taskId] })
      void qc.invalidateQueries({ queryKey: ['tooling-stock'] })
      void qc.invalidateQueries({ queryKey: ['tooling-ledger'] })
      void qc.invalidateQueries({ queryKey: ['toolroom-tools'] })
      onOpenChange(false)
    },
    onError: (e) => {
      // A refused save is final for its key: the next try is a new one
      setSaveKey(newKey())
      toast({ title: t('toolReject.cannotSave'), description: errMsg(e), variant: 'destructive' })
    },
  })

  const row = (opt: ToolingOption) => {
    const n = qty[keyOf(opt)]?.qty ?? 0
    return (
      <li key={keyOf(opt)} className={cn('flex items-center gap-3 rounded-xl border px-3 py-2', n > 0 ? 'border-red-400 bg-red-50 dark:bg-red-950/30' : 'border-border')}>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-base font-bold">{opt.code}</span>
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold uppercase text-muted-foreground">
              {t(opt.kind === 'insert' ? 'toolReject.insert' : 'toolReject.tool')}
            </span>
          </div>
          <div className="truncate text-sm text-muted-foreground">
            {opt.name} · <span className={cn(opt.stock - n <= 0 && 'font-semibold text-red-600')}>{t('toolReject.inStock', { n: opt.stock - n })}</span>
          </div>
        </div>
        <button type="button" aria-label="−" disabled={n === 0} onClick={() => bump(opt, -1)}
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border text-foreground hover:bg-accent disabled:opacity-30">
          <Minus className="h-5 w-5" />
        </button>
        <span className="w-8 text-center text-xl font-bold tabular-nums">{n}</span>
        <button type="button" aria-label="+" disabled={n >= Math.min(opt.stock, 999)} onClick={() => bump(opt, 1)}
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border text-foreground hover:bg-accent disabled:opacity-30">
          <Plus className="h-5 w-5" />
        </button>
      </li>
    )
  }

  const canSave = total > 0 && !!reason && !save.isPending

  return (
    <Modal open={open} onOpenChange={(o) => { if (!save.isPending) onOpenChange(o) }} title={t('toolReject.button')} description={t('toolReject.hint')} size="lg"
      footer={
        <button type="button" disabled={!canSave} onClick={() => save.mutate()}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-red-600 text-lg font-bold text-white hover:bg-red-700 disabled:opacity-40 transition-colors">
          <PackageMinus className="h-6 w-6" />
          {save.isPending ? t('common.saving') : total > 0 ? t.p('toolReject.save', total) : t('toolReject.pickQty')}
        </button>
      }>
      <div className="space-y-4">
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-muted-foreground">{t('toolReject.onStep')}</h3>
          {stepQuery.isLoading ? <MachineLoader size="sm" /> : stepQuery.isError ? (
            <div className="flex items-center justify-between rounded-xl border border-red-300 p-3 text-sm text-red-700">
              {t('toolReject.loadError')}
              <button type="button" className="rounded-lg border px-3 py-2 font-semibold" onClick={() => void stepQuery.refetch()}>{t('common.retry')}</button>
            </div>
          ) : step.length === 0 && picked.length === 0 ? (
            <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">{t('toolReject.noneOnStep')}</p>
          ) : (
            <ul className="space-y-2">{[...step, ...picked].map(row)}</ul>
          )}
        </section>

        <section className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('toolReject.search')} className="h-12 pl-10 text-base" />
          </div>
          {q.length >= 2 && (searchQuery.isLoading ? <MachineLoader size="sm" /> : searchQuery.isError ? (
            <p className="text-sm text-red-600">{t('toolReject.loadError')}</p>
          ) : results.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('toolReject.noMatch')}</p>
          ) : (
            <ul className="space-y-2">{results.map(row)}</ul>
          ))}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-muted-foreground">{t('toolReject.why')}</h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {REASONS.map(([r, label]) => (
              <button key={r} type="button" onClick={() => setReason(r)}
                className={cn('min-h-12 rounded-xl border px-2 py-3 text-sm font-semibold transition-colors',
                  reason === r ? 'border-foreground bg-foreground text-background' : 'border-border text-foreground hover:border-muted-foreground')}>
                {t(label)}
              </button>
            ))}
          </div>
          <Textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} placeholder={t('common.notesOptional')} rows={2} />
        </section>
      </div>
    </Modal>
  )
}
