import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Minus, PackageMinus, Plus, Search } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Input } from '@/components/ui/input'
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
  /** Only tools or only inserts (the job screen has a button for each) */
  kind?: 'tool' | 'insert'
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
export function ToolingRejectDialog({ open, onOpenChange, taskId, kind }: Props) {
  const ofKind = (o: ToolingOption) => !kind || o.kind === kind
  const t = useT()
  const qc = useQueryClient()
  const [qty, setQty] = useState<Record<string, { opt: ToolingOption; qty: number }>>({})
  const [search, setSearch] = useState('')
  const [saveKey, setSaveKey] = useState(newKey)
  const q = useDebounce(search.trim(), 300)

  useEffect(() => {
    if (open) { setQty({}); setSearch(''); setSaveKey(newKey()) }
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

  const step = useMemo(() => (stepQuery.data?.step ?? []).filter(ofKind), [stepQuery.data, kind]) // eslint-disable-line react-hooks/exhaustive-deps
  // Picked from a search: stay on the list after the search box changes
  const picked = Object.values(qty).filter((p) => p.qty > 0 && !step.some((s) => keyOf(s) === keyOf(p.opt))).map((p) => p.opt)
  const shown = new Set([...step, ...picked].map(keyOf))
  // No insert on the step: the shop's inserts are offered with the step list
  const more = (stepQuery.data?.results ?? []).filter((r) => ofKind(r) && !shown.has(keyOf(r)))
  for (const m of more) shown.add(keyOf(m))
  const results = q.length >= 2 ? (searchQuery.data?.results ?? []).filter((r) => ofKind(r) && !shown.has(keyOf(r))) : []

  const lines = Object.values(qty).filter((p) => p.qty > 0)
  const total = lines.reduce((s, p) => s + p.qty, 0)

  // Tap a card = 1 rejected; − / + change it (0 takes it off)
  const bump = (opt: ToolingOption, d: number) => setQty((m) => {
    const cur = m[keyOf(opt)]?.qty ?? 0
    return { ...m, [keyOf(opt)]: { opt, qty: Math.max(0, Math.min(cur + d, 999)) } }
  })

  const save = useMutation({
    mutationFn: (why: ToolingRejectReason) => shopfloorApi.rejectTooling(taskId, {
      lines: lines.map((p) => ({ kind: p.opt.kind, id: p.opt.id, qty: p.qty })),
      reason: why,
      note: null,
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

  const card = (opt: ToolingOption) => {
    const n = qty[keyOf(opt)]?.qty ?? 0
    return (
      <li key={keyOf(opt)}
        className={cn('relative flex flex-col rounded-xl border-2 p-2 transition-colors', n > 0 ? 'border-red-500 bg-red-50 dark:bg-red-950/30' : 'border-border hover:border-muted-foreground')}>
        <button type="button" onClick={() => { if (n === 0) bump(opt, 1) }} className="min-w-0 text-left">
          <span className={cn('mb-0.5 inline-block rounded px-1 text-[10px] font-bold uppercase', opt.kind === 'insert' ? 'bg-sky-100 text-sky-800' : 'bg-muted text-muted-foreground')}>
            {t(opt.kind === 'insert' ? 'toolReject.insert' : 'toolReject.tool')}
          </span>
          <span className="block truncate text-sm font-bold leading-tight">{opt.code}</span>
          <span className="block truncate text-xs text-muted-foreground">{opt.name}</span>
          <span className={cn('block text-xs', opt.stock <= 0 ? 'text-red-600' : 'text-muted-foreground')}>{t('toolReject.inStock', { n: opt.stock })}</span>
        </button>
        {n > 0 && (
          <div className="mt-1.5 flex items-center justify-between gap-1">
            <button type="button" aria-label="−" onClick={() => bump(opt, -1)}
              className="flex h-9 w-9 items-center justify-center rounded-lg border bg-background"><Minus className="h-4 w-4" /></button>
            <span className="text-lg font-black tabular-nums text-red-700">{n}</span>
            <button type="button" aria-label="+" onClick={() => bump(opt, 1)}
              className="flex h-9 w-9 items-center justify-center rounded-lg border bg-background"><Plus className="h-4 w-4" /></button>
          </div>
        )}
      </li>
    )
  }
  const GRID = 'grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4'

  return (
    <Modal open={open} onOpenChange={(o) => { if (!save.isPending) onOpenChange(o) }} title={kind === 'insert' ? 'Insert rejected' : kind === 'tool' ? 'Tool rejected' : t('toolReject.button')} size="lg">
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('toolReject.search')} className="h-10 pl-9" />
        </div>
        {stepQuery.isLoading ? <MachineLoader size="sm" /> : stepQuery.isError ? (
          <div className="flex items-center justify-between rounded-xl border border-red-300 p-3 text-sm text-red-700">
            {t('toolReject.loadError')}
            <button type="button" className="rounded-lg border px-3 py-2 font-semibold" onClick={() => void stepQuery.refetch()}>{t('common.retry')}</button>
          </div>
        ) : (
          <ul className={GRID}>{[...step, ...picked, ...more].map(card)}</ul>
        )}
        {q.length >= 2 && (searchQuery.isLoading ? <MachineLoader size="sm" /> : results.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('toolReject.noMatch')}</p>
        ) : <ul className={GRID}>{results.map(card)}</ul>)}
        {!stepQuery.isLoading && !step.length && !picked.length && !more.length && q.length < 2 && (
          <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">{t('toolReject.noneOnStep')}</p>
        )}

        {/* Tap the reason = saved (no extra Save button) */}
        <div className="border-t pt-3">
          <p className="mb-2 text-sm font-semibold">{total > 0 ? `${t('toolReject.why')} — ${total}` : 'Tap the tool / insert, then the reason'}</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {REASONS.map(([r, label]) => (
              <button key={r} type="button" disabled={!total || save.isPending} onClick={() => save.mutate(r)}
                className="h-14 rounded-xl bg-red-600 px-2 text-sm font-bold text-white hover:bg-red-700 disabled:bg-muted disabled:text-muted-foreground">
                {save.isPending && save.variables === r ? t('common.saving') : t(label)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  )
}
