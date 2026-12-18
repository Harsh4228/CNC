/**
 * Prove-out record of one NC program version: the five steps from read-through to first-off sign-off, each with who,
 * when, result and notes, and the measured values of the first part (feature, drawing size, measured). The record
 * is kept on the server. It shows how far the proof is; it does not stop a release.
 */
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ClipboardCheck, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { EmptyState } from '@/components/shared/EmptyState'
import { FormField } from '@/components/shared/FormField'
import { InfoHint } from '@/components/shared/InfoHint'
import { Modal } from '@/components/shared/Modal'
import { SectionCard } from '@/components/shared/SectionCard'
import { StatTile } from '@/components/shared/StatTile'
import { Stepper } from '@/components/shared/Stepper'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import { proveOutApi, type ProveEntry, type ProveMeasurement, type ProveResult, type ProveStepKey, type ProveStepRow } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/utils'

const SELECT = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'
const RESULT_LABEL: Record<ProveResult, string> = { PASS: 'Pass', FAIL: 'Fail', NOTE: 'Note' }
const RESULT_VARIANT = { PASS: 'success', FAIL: 'error', NOTE: 'outline' } as const
const tone = { NOT_YET: 'neutral', DRY_RUN_DONE: 'info', FIRST_PART: 'success', FAILED: 'danger' } as const

const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16) }
const emptyRow = (): ProveMeasurement => ({ feature: '', nominal: '', measured: '', unit: 'mm' })
const gapText = (g: number | null | undefined) => (g === null || g === undefined ? '' : `${g > 0 ? '+' : ''}${g}`)

export function ProveOutPanel({ programId, versionId }: { programId: string; versionId: string }) {
  const canEdit = usePermissions().can('engineering.edit')
  const [open, setOpen] = useState<ProveStepKey | null>(null)
  const q = useQuery({ queryKey: ['nc-prove-out', versionId], queryFn: () => proveOutApi.get(programId, versionId) })

  if (q.isLoading) return <div className="space-y-3"><Skeleton className="h-20 w-full" /><Skeleton className="h-48 w-full" /></div>
  if (q.error || !q.data) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
        <span className="min-w-0 break-words">Could not load the prove-out record. {apiMessage(q.error)}</span>
        <Button variant="outline" size="sm" onClick={() => { void q.refetch() }}>Try again</Button>
      </div>
    )
  }
  const { state, steps, entries } = q.data
  const passed = steps.filter(s => s.latest?.result === 'PASS').length
  const next = steps.find(s => s.latest?.result !== 'PASS') ?? steps[steps.length - 1]
  const part = steps.find(s => s.key === 'FIRST_PART')?.latest
  const rows = part?.measurements ?? []

  return (
    <div className="min-w-0 space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Proof state" value={state.label} tone={tone[state.code]} hint={state.detail} />
        <StatTile label="Steps passed" value={passed} unit={`of ${steps.length}`} />
        <StatTile label="Measured values" value={rows.length} unit="on the first part" />
        <StatTile label="Entries recorded" value={entries.length} />
      </div>

      <SectionCard title="Prove-out checklist" icon={ClipboardCheck}
        description="Do the steps in order on the real machine and write down each result. Releasing still works as before: this shows how far the proof is."
        actions={canEdit ? <Button size="sm" onClick={() => setOpen(next.key)}><Plus className="mr-1 h-3.5 w-3.5" />Record a step</Button> : undefined}>
        <Stepper className="mb-4" steps={steps.map(s => ({ key: s.key, label: s.label }))} current={next.key} />
        <ul className="divide-y">
          {steps.map(s => <StepLine key={s.key} s={s} />)}
        </ul>
      </SectionCard>

      <SectionCard title="First part: measured values" description="Drawing size against what was measured. The gap is only shown, it is not judged against the tolerance.">
        {rows.length === 0 ? (
          <EmptyState title="No measured values yet" description="Record the first-part step with the features you measured." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[28rem] text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1 pr-3 font-medium">Feature</th><th className="py-1 pr-3 text-right font-medium">Drawing</th><th className="py-1 pr-3 text-right font-medium">Measured</th><th className="py-1 text-right font-medium">Gap</th></tr></thead>
              <tbody>
                {rows.map((m, i) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="max-w-[16rem] truncate py-1.5 pr-3" title={m.feature}>{m.feature}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{m.nominal}{m.unit ? ` ${m.unit}` : ''}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{m.measured}{m.unit ? ` ${m.unit}` : ''}</td>
                    <td className="py-1.5 text-right tabular-nums">{gapText(part?.gaps[i])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <SectionCard title="History" description="Every entry, newest first. Older entries are kept.">
        {entries.length === 0 ? <EmptyState title="Nothing recorded yet" description="The first entry starts the record." /> : (
          <ul className="space-y-2">
            {[...entries].reverse().map(e => <HistoryLine key={e.id} e={e} label={steps.find(s => s.key === e.step)?.label ?? e.step} />)}
          </ul>
        )}
      </SectionCard>

      {open && <RecordDialog programId={programId} versionId={versionId} steps={steps} start={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

function StepLine({ s }: { s: ProveStepRow }) {
  const l = s.latest
  return (
    <li className="flex min-w-0 flex-wrap items-start justify-between gap-2 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm font-medium">{s.label}</p>
        <p className="break-words text-xs text-muted-foreground">{s.what}</p>
        {l && <p className="mt-0.5 break-words text-xs text-muted-foreground">{[l.doneByName ?? l.recordedByName, formatDateTime(l.doneAt)].filter(Boolean).join(' · ')}{l.note ? ` — ${l.note}` : ''}</p>}
      </div>
      <Badge variant={l ? RESULT_VARIANT[l.result] : 'outline'} className="shrink-0 whitespace-nowrap">{l ? RESULT_LABEL[l.result] : 'Not done'}</Badge>
    </li>
  )
}

function HistoryLine({ e, label }: { e: ProveEntry; label: string }) {
  return (
    <li className="min-w-0 rounded-md border px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={RESULT_VARIANT[e.result]} className="whitespace-nowrap">{RESULT_LABEL[e.result]}</Badge>
        <span className="min-w-0 break-words font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{formatDateTime(e.doneAt)}{e.doneByName ? ` · ${e.doneByName}` : ''}{e.recordedByName && e.recordedByName !== e.doneByName ? ` · entered by ${e.recordedByName}` : ''}</span>
      </div>
      {e.note && <p className="mt-1 break-words text-xs text-muted-foreground">{e.note}</p>}
    </li>
  )
}

function RecordDialog({ programId, versionId, steps, start, onClose }: { programId: string; versionId: string; steps: ProveStepRow[]; start: ProveStepKey; onClose: () => void }) {
  const qc = useQueryClient()
  const { user } = useAuth()
  const [step, setStep] = useState<ProveStepKey>(start)
  const [result, setResult] = useState<ProveResult>('PASS')
  const [by, setBy] = useState(user?.name ?? user?.username ?? '')
  const [at, setAt] = useState(nowLocal)
  const [note, setNote] = useState('')
  const [rows, setRows] = useState<ProveMeasurement[]>([emptyRow()])
  const isPart = step === 'FIRST_PART'
  const filled = useMemo(() => rows.filter(r => r.feature.trim() && r.nominal.trim() && r.measured.trim()), [rows])
  const problem = result !== 'PASS' && !note.trim() ? 'Write what happened.' : isPart && result === 'PASS' && filled.length === 0 ? 'A passed first part needs at least one measured value.' : null
  const setRow = (i: number, p: Partial<ProveMeasurement>) => setRows(r => r.map((x, j) => (j === i ? { ...x, ...p } : x)))

  const save = useMutation({
    mutationFn: () => proveOutApi.add(programId, versionId, {
      step, result, note: note.trim() || null, doneByName: by.trim() || null, doneAt: new Date(at).toISOString(),
      ...(isPart && filled.length ? { measurements: filled.map(r => ({ ...r, feature: r.feature.trim(), nominal: r.nominal.trim(), measured: r.measured.trim(), unit: r.unit?.trim() || null })) } : {}),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['nc-prove-out', versionId] }); void qc.invalidateQueries({ queryKey: ['setup-sheet', programId, versionId] }); toast({ title: 'Prove-out step recorded' }); onClose() },
    onError: e => toast({ title: 'Could not record the step', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <Modal open onOpenChange={o => { if (!o && !save.isPending) onClose() }} size="lg" title="Record a prove-out step"
      description="Write what happened on the machine. Older entries stay in the history."
      footer={<><Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button><Button onClick={() => save.mutate()} disabled={save.isPending || !!problem}>{save.isPending ? 'Saving...' : 'Save'}</Button></>}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField label="Step"><select className={SELECT} value={step} onChange={e => setStep(e.target.value as ProveStepKey)}>{steps.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}</select></FormField>
          <FormField label="Result"><select className={SELECT} value={result} onChange={e => setResult(e.target.value as ProveResult)}><option value="PASS">Pass</option><option value="FAIL">Fail</option><option value="NOTE">Note only</option></select></FormField>
          <FormField label="Done by" hint="Who did the step (the setter, the programmer)"><Input value={by} maxLength={100} onChange={e => setBy(e.target.value)} /></FormField>
          <FormField label="When"><Input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} /></FormField>
        </div>
        <FormField label={result === 'PASS' ? 'Note (optional)' : 'What happened'} required={result !== 'PASS'} error={problem && result !== 'PASS' ? problem : undefined}>
          <Textarea rows={3} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />
        </FormField>
        {isPart && (
          <div className="space-y-2">
            <p className="flex items-center gap-1 text-sm font-medium">Measured values<InfoHint text="One row per feature you measured: the size on the drawing and what your gauge showed." /></p>
            {rows.map((r, i) => (
              <div key={i} className="grid min-w-0 grid-cols-[minmax(0,1fr)_5rem_5rem_3.5rem_2rem] items-center gap-2">
                <Input aria-label="Feature" placeholder="Feature (Ø20 bore)" value={r.feature} maxLength={120} onChange={e => setRow(i, { feature: e.target.value })} />
                <Input aria-label="Drawing size" inputMode="decimal" placeholder="Drawing" value={r.nominal} maxLength={30} onChange={e => setRow(i, { nominal: e.target.value })} />
                <Input aria-label="Measured" inputMode="decimal" placeholder="Measured" value={r.measured} maxLength={30} onChange={e => setRow(i, { measured: e.target.value })} />
                <Input aria-label="Unit" value={r.unit ?? ''} maxLength={10} onChange={e => setRow(i, { unit: e.target.value })} />
                <Button variant="ghost" size="icon" aria-label="Remove row" disabled={rows.length === 1} onClick={() => setRows(x => x.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
            <Button variant="ghost" size="sm" onClick={() => setRows(x => [...x, emptyRow()])} disabled={rows.length >= 60}><Plus className="mr-1 h-3.5 w-3.5" />Add a feature</Button>
            {problem && result === 'PASS' && <p role="alert" className="text-xs text-red-700">{problem}</p>}
          </div>
        )}
      </div>
    </Modal>
  )
}
