/**
 * The work instruction of one routing step: the controlling document of a machine without an NC program
 * (conventional lathe, radial drill, grinder, gear machine…). Versions as chips; a draft is edited here, then
 * Reviewed → Released (engineering.approve). A released version is fixed — "New version" copies it into a draft.
 */
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, ClipboardList, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, type WorkInstruction, type WorkInstructionStep, type WorkInstructionVersion } from '@/lib/api'
import { errorMessage } from '@/lib/platformApi'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'

const STATUS_TEXT: Record<WorkInstructionVersion['status'], string> = { DRAFT: 'Draft', REVIEWED: 'Reviewed', RELEASED: 'Released', SUPERSEDED: 'Old' }
const STATUS_TONE: Record<WorkInstructionVersion['status'], string> = {
  DRAFT: 'border-slate-300 text-slate-700', REVIEWED: 'border-amber-300 text-amber-800',
  RELEASED: 'border-emerald-300 text-emerald-800', SUPERSEDED: 'border-slate-200 text-slate-400',
}
const STEP_FIELDS: { key: keyof WorkInstructionStep; label: string; placeholder: string }[] = [
  { key: 'tool', label: 'Tool', placeholder: 'Ø6.8 HSS drill' },
  { key: 'speed', label: 'Speed', placeholder: '710 rpm' },
  { key: 'feed', label: 'Feed', placeholder: '0.1 mm/rev' },
  { key: 'depthOfCut', label: 'Depth of cut', placeholder: '1 mm' },
  { key: 'coolant', label: 'Coolant', placeholder: 'Soluble oil' },
  { key: 'check', label: 'Size to hit / gauge', placeholder: '45.0 ±0.1 with vernier' },
]

type Draft = Pick<WorkInstructionVersion, 'setupNotes' | 'inputCondition' | 'machineSettings' | 'safetyNotes' | 'changeNote' | 'steps'>
const draftOf = (v: WorkInstructionVersion): Draft => ({
  setupNotes: v.setupNotes, inputCondition: v.inputCondition, machineSettings: v.machineSettings,
  safetyNotes: v.safetyNotes, changeNote: v.changeNote, steps: v.steps,
})

export function StepWorkInstructionPanel({ opId }: { opId: string }) {
  const qc = useQueryClient()
  const perms = usePermissions()
  const canEdit = perms.can('engineering.edit')
  const canApprove = perms.can('engineering.approve')
  const key = ['op-work-instruction', opId]
  const [selected, setSelected] = useState<string | null>(null)

  const { data: wi, isLoading, isError, refetch } = useQuery({ queryKey: key, queryFn: () => engineeringApi.getWorkInstruction(opId) })
  const versions = wi?.versions ?? []

  useEffect(() => {
    if (!versions.length || (selected && versions.some(v => v.id === selected))) return
    setSelected((versions.find(v => v.status === 'DRAFT' || v.status === 'REVIEWED') ?? versions.find(v => v.status === 'RELEASED') ?? versions[0]).id)
  }, [wi?.id, versions.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const onDone = (data: WorkInstruction, title: string) => {
    qc.setQueryData(key, data)
    qc.invalidateQueries({ queryKey: ['item-flow-status'] })
    toast({ title })
  }
  const onError = (title: string) => (e: unknown) => toast({ title, description: errorMessage(e), variant: 'destructive' })

  const start = useMutation({
    mutationFn: () => engineeringApi.startWorkInstruction(opId),
    onSuccess: (d) => { setSelected(d.versions[0]?.id ?? null); onDone(d, `${d.wiNo} started — check the steps drafted from this operation`) },
    onError: onError('Could not start the work instruction'),
  })

  if (isLoading) return <MachineLoader label="Loading work instruction…" className="min-h-[8rem]" />
  if (isError) {
    return (
      <div className="rounded-lg border border-destructive/40 p-4 text-sm">
        Could not load the work instruction. <Button variant="link" className="h-auto p-0" onClick={() => refetch()}>Try again</Button>
      </div>
    )
  }

  if (!wi) {
    return (
      <div className="flex flex-col gap-3 rounded-lg border border-dashed p-4 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1 space-y-1 text-sm">
          <p className="flex items-center gap-1.5 font-semibold"><ClipboardList className="h-4 w-4" />No work instruction for this step yet</p>
          <p className="text-xs text-muted-foreground">
            For a machine without an NC program: numbered cuts with tool, speed, feed and the size to hit. The first draft is made from
            this step&apos;s instructions, tools and gauges.
          </p>
        </div>
        <Button className="shrink-0" disabled={!canEdit || start.isPending} title={canEdit ? undefined : 'Needs the engineering edit permission'}
          onClick={() => start.mutate()}>
          <Plus className="mr-1.5 h-4 w-4" />{start.isPending ? 'Starting…' : 'Start work instruction'}
        </Button>
      </div>
    )
  }

  const version = versions.find(v => v.id === selected) ?? versions[0]
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="font-mono font-semibold">{wi.wiNo}</span>
        <span className="text-muted-foreground">· Versions:</span>
        {versions.map(v => (
          <button key={v.id} type="button" onClick={() => setSelected(v.id)}
            className={cn('rounded-full border px-2.5 py-0.5 font-medium', STATUS_TONE[v.status],
              version?.id === v.id ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted')}>
            v{v.version} · {STATUS_TEXT[v.status]}
          </button>
        ))}
      </div>
      {version && (
        <VersionEditor key={version.id} wi={wi} version={version} canEdit={canEdit} canApprove={canApprove}
          onDone={onDone} onError={onError} onSelect={setSelected} />
      )}
    </div>
  )
}

function VersionEditor({ wi, version, canEdit, canApprove, onDone, onError, onSelect }: {
  wi: WorkInstruction; version: WorkInstructionVersion; canEdit: boolean; canApprove: boolean
  onDone: (d: WorkInstruction, title: string) => void; onError: (title: string) => (e: unknown) => void; onSelect: (id: string) => void
}) {
  const qc = useQueryClient()
  const editable = version.status === 'DRAFT' && canEdit
  const [draft, setDraft] = useState<Draft>(() => draftOf(version))
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(version))
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft(d => ({ ...d, [k]: v }))
  const setStep = (i: number, patch: Partial<WorkInstructionStep>) => set('steps', draft.steps.map((s, n) => (n === i ? { ...s, ...patch } : s)))
  const move = (i: number, by: number) => {
    const steps = [...draft.steps]; const [s] = steps.splice(i, 1); steps.splice(i + by, 0, s); set('steps', steps)
  }

  const save = useMutation({
    mutationFn: () => engineeringApi.saveWorkInstruction(wi.id, version.id, { ...draft, steps: draft.steps.filter(s => s.text.trim()) }),
    onSuccess: (v) => {
      qc.setQueryData<WorkInstruction | null>(['op-work-instruction', wi.routingOperationId], old => (old ? { ...old, versions: old.versions.map(x => (x.id === v.id ? v : x)) } : old))
      setDraft(draftOf(v))
      toast({ title: 'Saved' })
    },
    onError: onError('Could not save'),
  })
  const act = useMutation({
    mutationFn: (a: 'review' | 'back-to-draft' | 'release') => engineeringApi.workInstructionAction(wi.id, version.id, a),
    onSuccess: (d, a) => onDone(d, a === 'release' ? `v${version.version} released — the next work order runs it` : a === 'review' ? `v${version.version} reviewed` : 'Back to draft'),
    onError: onError('Could not change the status'),
  })
  const newVersion = useMutation({
    mutationFn: () => engineeringApi.newWorkInstructionVersion(wi.id),
    onSuccess: (d) => { const v = d.versions.find(x => x.status === 'DRAFT'); if (v) onSelect(v.id); onDone(d, 'New draft version') },
    onError: onError('Could not make a new version'),
  })
  const openVersion = wi.versions.some(v => v.status === 'DRAFT' || v.status === 'REVIEWED')

  const text = (k: 'setupNotes' | 'inputCondition' | 'machineSettings' | 'safetyNotes', label: string, hint: string) => (
    <FormField label={label} hint={hint}>
      <Textarea rows={2} value={draft[k] ?? ''} disabled={!editable} onChange={e => set(k, e.target.value || null)} />
    </FormField>
  )

  return (
    <div className="space-y-4 rounded-lg border p-4">
      <div className="grid gap-3 md:grid-cols-2">
        {text('setupNotes', 'Setup', 'Orientation, locating and clamping points, jaws or fixture, where to set zero')}
        {text('inputCondition', 'Part coming in', 'Size and condition from the previous step')}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">Steps</p>
        {!draft.steps.length && <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">No steps yet. Add the first cut below.</p>}
        <ol className="space-y-2">
          {draft.steps.map((s, i) => (
            <li key={i} className="rounded-md border bg-muted/20 p-3">
              <div className="flex items-start gap-2">
                <span className="mt-2 w-6 shrink-0 text-right font-mono text-sm font-semibold">{i + 1}.</span>
                <Input aria-label={`Step ${i + 1}`} value={s.text} disabled={!editable} placeholder="Face to 45.0 ±0.1"
                  onChange={e => setStep(i, { text: e.target.value })} />
                {editable && (
                  <div className="flex shrink-0">
                    <Button variant="ghost" size="icon" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" aria-label="Move down" disabled={i === draft.steps.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" aria-label="Remove step" onClick={() => set('steps', draft.steps.filter((_, n) => n !== i))}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                )}
              </div>
              <div className="mt-2 grid gap-2 pl-8 sm:grid-cols-3 lg:grid-cols-6">
                {STEP_FIELDS.map(f => (
                  <Input key={f.key} aria-label={`${f.label}, step ${i + 1}`} title={f.label} placeholder={f.placeholder} disabled={!editable}
                    value={s[f.key] ?? ''} onChange={e => setStep(i, { [f.key]: e.target.value || null })} className="h-8 text-xs" />
                ))}
              </div>
            </li>
          ))}
        </ol>
        {editable && (
          <Button variant="outline" size="sm" onClick={() => set('steps', [...draft.steps, { text: '' }])}>
            <Plus className="mr-1 h-4 w-4" />Add step
          </Button>
        )}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {text('machineSettings', 'Machine settings', 'Gear, broaching and special machines: cutter, change gears, index plate, stroke')}
        {text('safetyNotes', 'Safety', 'Guards, PPE, lifting')}
      </div>
      {version.version > 1 && (
        <FormField label="What changed in this version">
          <Input value={draft.changeNote ?? ''} disabled={!editable} onChange={e => set('changeNote', e.target.value || null)} />
        </FormField>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
        {version.status === 'DRAFT' && (
          <>
            <Button variant="outline" disabled={!editable || !dirty || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save'}</Button>
            <Button disabled={!canApprove || dirty || act.isPending} title={!canApprove ? 'Needs the engineering approve permission' : dirty ? 'Save first' : undefined}
              onClick={() => act.mutate('review')}>Mark reviewed</Button>
          </>
        )}
        {version.status === 'REVIEWED' && (
          <>
            <Button variant="outline" disabled={!canEdit || act.isPending} onClick={() => act.mutate('back-to-draft')}>Back to draft</Button>
            <Button disabled={!canApprove || act.isPending} title={canApprove ? undefined : 'Needs the engineering approve permission'}
              onClick={() => act.mutate('release')}>Release</Button>
          </>
        )}
        {(version.status === 'RELEASED' || version.status === 'SUPERSEDED') && !openVersion && (
          <Button variant="outline" disabled={!canEdit || newVersion.isPending} onClick={() => newVersion.mutate()}>Edit as new version</Button>
        )}
      </div>
    </div>
  )
}
