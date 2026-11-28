import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Check, ChevronDown, CircleHelp, Lock, PlayCircle } from 'lucide-react'
import api from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

type SetupGroup = 'company' | 'costs' | 'masters' | 'part'
interface SetupStep {
  key: string; group: SetupGroup; label: string; hint: string; why: string; href: string; guide: string
  optional?: boolean; done: boolean
  /** How-to video linked by the platform */
  videoUrl?: string | null
}
export interface SetupStatus { steps: SetupStep[]; done: number; total: number }

/** The user guide bundled with the app (public/guide), opened at a step's section */
const guideLink = (section: string) => `/guide/index.html#${section}`

const GROUPS: { key: SetupGroup; title: string }[] = [
  { key: 'company', title: 'Your company' },
  { key: 'costs', title: 'Machines and costs' },
  { key: 'masters', title: 'Master data' },
  { key: 'part', title: 'Your first part' },
]

type State = 'done' | 'current' | 'open' | 'locked'

/**
 * "Set up your workspace": every step a shop needs before its first job, one after another in the order of the user
 * guide. Each step turns green by itself when its data exists (the API checks). Only the current step can be
 * started; the steps after it unlock in turn. Shown in the dashboard's "Getting started" panel (GettingStarted.tsx)
 * until every required step is done. Null for users who cannot change company settings.
 */
export function useSetupStatus() {
  const { can } = usePermissions()
  const allowed = can('admin.settings')
  const { data } = useQuery({
    queryKey: ['setup-status'],
    queryFn: () => api.get<SetupStatus>('/admin/setup-status').then((r) => r.data),
    enabled: allowed,
    staleTime: 60_000,
  })
  return allowed ? data ?? null : null
}

/** The steps, from the API's answer; `bare` inside a panel that has its own title */
export function SetupChecklistView({ data, bare }: { data: SetupStatus; bare?: boolean }) {
  const currentIdx = data.steps.findIndex((s) => !s.done && !s.optional)
  const current = data.steps[currentIdx]
  const stateOf = (s: SetupStep, i: number): State =>
    s.done ? 'done' : i === currentIdx ? 'current' : i < currentIdx ? 'open' : 'locked'

  const groups = GROUPS.map((g, n) => {
    const steps = data.steps.map((s, i) => ({ s, i })).filter(({ s }) => s.group === g.key)
    const required = steps.filter(({ s }) => !s.optional)
    return {
      ...g, n: n + 1, steps,
      doneCount: required.filter(({ s }) => s.done).length, requiredCount: required.length,
      complete: required.every(({ s }) => s.done),
      hasCurrent: steps.some(({ i }) => i === currentIdx),
    }
  }).filter((g) => g.steps.length)
  // The group being worked on is open; any group can be opened or closed with a tap (one at a time)
  const [open, setOpen] = useState<SetupGroup | null>(current?.group ?? null)
  const toggle = (k: SetupGroup) => setOpen((o) => (o === k ? null : k))
  const finished = groups.filter((g) => g.complete)
  const todo = groups.filter((g) => !g.complete)

  const stepList = (g: (typeof groups)[number]) => (
    <ol className="px-3 pb-1 pt-3">
      {g.steps.map(({ s, i }, k) => (
        <StepRow key={s.key} step={s} no={i + 1} state={stateOf(s, i)} last={k === g.steps.length - 1}
          currentNo={currentIdx + 1} currentLabel={current?.label} />
      ))}
    </ol>
  )

  return (
    <section aria-labelledby="setup-title" className={bare ? undefined : 'rounded-xl border bg-card p-4'}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 id="setup-title" className={bare ? 'sr-only' : 'font-semibold'}>Set up your workspace</h2>
        <div className="flex min-w-[10rem] flex-1 items-center gap-3">
          <Progress value={(data.done / data.total) * 100} className="h-2 flex-1" />
          <span className="shrink-0 text-sm font-medium tabular-nums">{data.done} of {data.total} done</span>
        </div>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Finish these before your first job — tap a section to see its steps. Steps tick themselves off when you save the data.
      </p>

      {/* Finished sections: small green chips (tap to look inside) */}
      {finished.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {finished.map((g) => (
            <button key={g.key} type="button" onClick={() => toggle(g.key)} aria-expanded={open === g.key}
              className={cn('inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100',
                open === g.key && 'ring-2 ring-emerald-300')}>
              <Check className="h-3.5 w-3.5" />{g.title}
            </button>
          ))}
        </div>
      )}
      {finished.map((g) => open === g.key && (
        <div key={g.key} className="mt-2 rounded-lg border border-emerald-200">{stepList(g)}</div>
      ))}

      {/* Sections still to do: one line each, the open one shows its steps */}
      <div className="mt-3 space-y-2">
        {todo.map((g) => {
          const isOpen = open === g.key
          const locked = !g.hasCurrent && g.steps.every(({ s, i }) => s.done || stateOf(s, i) === 'locked')
          const nextHere = g.steps.find(({ s }) => !s.done && !s.optional)?.s
          return (
            <div key={g.key} className={cn('rounded-lg border', g.hasCurrent && 'border-primary/40')}>
              <button type="button" onClick={() => toggle(g.key)} aria-expanded={isOpen}
                className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/40">
                <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-semibold',
                  g.hasCurrent ? 'bg-primary text-primary-foreground' : 'border text-muted-foreground')}>
                  {locked ? <Lock className="h-3.5 w-3.5" /> : g.n}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn('block font-medium', locked && 'text-muted-foreground')}>{g.title}</span>
                  {!isOpen && nextHere && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {g.hasCurrent ? `Next: ${nextHere.label}` : locked ? 'Opens after the section above' : `To do: ${nextHere.label}`}
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{g.doneCount}/{g.requiredCount}</span>
                <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', isOpen && 'rotate-180')} />
              </button>
              {isOpen && <div className="border-t">{stepList(g)}</div>}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function StepRow({ step: s, no, state, last, currentNo, currentLabel }: {
  step: SetupStep; no: number; state: State; last: boolean; currentNo: number; currentLabel?: string
}) {
  const marker = state === 'done'
    ? <span className="grid h-7 w-7 place-items-center rounded-full bg-emerald-600 text-white" aria-label="Done"><Check className="h-4 w-4" /></span>
    : state === 'current'
      ? <span className="grid h-7 w-7 place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground ring-4 ring-primary/15" aria-label="Do now">{no}</span>
      : state === 'locked'
        ? <span className="grid h-7 w-7 place-items-center rounded-full border bg-muted text-muted-foreground" aria-label="Locked"><Lock className="h-3.5 w-3.5" /></span>
        : <span className="grid h-7 w-7 place-items-center rounded-full border text-sm font-semibold text-muted-foreground" aria-label="To do">{no}</span>

  return (
    <li className="relative flex gap-3">
      {/* The line that joins the steps of a group */}
      <div className="flex flex-col items-center">
        {marker}
        {!last && <span className={cn('w-0.5 flex-1', state === 'done' ? 'bg-emerald-300' : 'bg-border')} />}
      </div>

      <div className={cn('mb-3 min-w-0 flex-1 rounded-lg px-3 py-2',
        state === 'current' ? 'border-2 border-primary/40 bg-primary/5' : 'border border-transparent')}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className={cn('font-medium leading-tight', state === 'locked' && 'text-muted-foreground')}>
              {no}. {s.label}
              {s.optional && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-2xs font-normal text-muted-foreground">Optional</span>}
            </p>
            <p className={cn('mt-0.5 text-xs', state === 'done' ? 'font-medium text-emerald-700' : 'text-muted-foreground')}>
              {state === 'done' ? 'Completed'
                : state === 'locked' ? `Unlocks after step ${currentNo}${currentLabel ? ` · ${currentLabel}` : ''}`
                : s.hint}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {s.videoUrl && (
              <a href={s.videoUrl} target="_blank" rel="noopener noreferrer" aria-label={`Video: ${s.label}`} title="Watch how (video)"
                className="rounded p-0.5 text-primary hover:bg-muted">
                <PlayCircle className="h-4 w-4" />
              </a>
            )}
            <a href={guideLink(s.guide)} target="_blank" rel="noreferrer" aria-label={`How to do: ${s.label}`} title="How to do it (user guide)"
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
              <CircleHelp className="h-4 w-4" />
            </a>
            {state === 'done' && (
              <Link to={s.href} className="text-xs font-medium text-primary hover:underline">View</Link>
            )}
            {state === 'open' && (
              <Link to={s.href} className="text-xs font-medium text-primary hover:underline">{s.optional ? 'Add' : 'Open'}</Link>
            )}
          </div>
        </div>

        {/* The step to do now: what, why and the one button that starts it */}
        {state === 'current' && (
          <div className="mt-2 flex flex-wrap items-end justify-between gap-2">
            <p className="text-xs text-muted-foreground"><span className="font-medium text-foreground">Why:</span> {s.why}</p>
            <Link to={s.href} className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90">
              Start <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        )}
      </div>
    </li>
  )
}
