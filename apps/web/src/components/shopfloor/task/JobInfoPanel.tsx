import { useState } from 'react'
import {
  ArrowDownToLine, ChevronDown, ChevronUp, ClipboardList, Clock, Droplets, FileCode, FileText, Gauge, MoveRight, RotateCw,
  Settings2, ShieldCheck, Sparkles, Timer, Wrench, type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { TaskDetail } from '@/types/production'

type Operation = NonNullable<TaskDetail['operation']>

const num = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? null : Number(v))

/** The step's key facts, in the order the operator reads them; empty ones are left out */
const factsOf = (o: Operation, drawingNo: string | null) => {
  const facts: [string, string | null][] = [
    ['Drawing no.', drawingNo ?? o.drawingNo],
    ['NC program', o.ncProgramRef],
    ['Fixture', o.fixtureCode],
    ['Setup time', num(o.setupTimeMin) !== null ? `${num(o.setupTimeMin)} min` : null],
    ['Cycle time', num(o.cycleTimeMin) !== null ? `${num(o.cycleTimeMin)} min / pc` : null],
    ['Spindle', o.spindleRpm ? `${o.spindleRpm} rpm` : null],
    ['Cutting speed', num(o.cuttingSpeedMmin) !== null ? `${num(o.cuttingSpeedMmin)} m/min` : null],
    ['Feed', num(o.feedMmRev) !== null ? `${num(o.feedMmRev)} mm/rev` : null],
    ['Depth of cut', num(o.depthOfCutMm) !== null ? `${num(o.depthOfCutMm)} mm` : null],
    ['Coolant', o.coolantType ? o.coolantType.replace(/_/g, ' ') : null],
    ['Surface finish', num(o.surfaceFinishRa) !== null ? `Ra ${num(o.surfaceFinishRa)}` : null],
    ['Inspection', o.qualityCheckType ? `${o.qualityCheckType.replace(/_/g, ' ')}${o.inspectionFrequency ? ` · every ${o.inspectionFrequency} pcs` : ''}` : null],
  ]
  return facts.filter(([, v]) => !!v) as [string, string][]
}

export type JobFact = { icon: LucideIcon; label: string; value: React.ReactNode; alert?: boolean }

const PROCESS_ICON: Record<string, LucideIcon> = {
  Fixture: Wrench, Spindle: RotateCw, 'Cutting speed': Gauge, Feed: MoveRight, 'Depth of cut': ArrowDownToLine,
  Coolant: Droplets, 'Surface finish': Sparkles, Inspection: ShieldCheck,
}

function SectionTitle({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
      <Icon className="h-4 w-4" />{children}
    </p>
  )
}

/** Icon in a soft square, small label, value — one fact per row */
function FactRow({ icon: Icon, label, value, alert, mono }: JobFact & { mono?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-3 py-2">
      <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', alert ? 'bg-red-50 text-red-600' : 'bg-slate-100 text-slate-500')}>
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <p className="text-[11px] font-medium text-slate-500">{label}</p>
        <div className={cn('break-words text-sm font-semibold', alert ? 'text-red-600' : 'text-slate-900', mono && 'font-mono')}>{value}</div>
      </div>
    </div>
  )
}

/**
 * Job details, shown in the popup opened from the ⓘ in the task screen's header: a summary on top (given by the
 * screen), the job (WO, item, lot, due, machine, operator, first-off) and the step's process facts — drawing and NC
 * program as chips, setup and cycle time as two big tiles, the cutting data as rows. Tools and checks stay in JobInfoPanel.
 */
export function JobFacts({ summary, job, operation, drawingNo }: {
  summary: React.ReactNode; job: JobFact[]; operation: Operation | null; drawingNo: string | null
}) {
  const o = operation
  const drg = drawingNo ?? o?.drawingNo ?? null
  const setup = o ? num(o.setupTimeMin) : null
  const cycle = o ? num(o.cycleTimeMin) : null
  const rest = o ? factsOf(o, drawingNo).filter(([l]) => !!PROCESS_ICON[l]) : []
  const hasProcess = !!(drg || o?.ncProgramRef || setup !== null || cycle !== null || rest.length)
  return (
    <div className="space-y-5">
      {summary}

      <section>
        <SectionTitle icon={ClipboardList}>Job</SectionTitle>
        <div className="grid divide-y divide-slate-100 rounded-xl border border-slate-200 px-3 sm:grid-cols-2 sm:divide-y-0 sm:gap-x-6">
          {job.map((f) => <FactRow key={f.label} {...f} />)}
        </div>
      </section>

      {hasProcess && (
        <section>
          <SectionTitle icon={Settings2}>Process</SectionTitle>
          {(drg || o?.ncProgramRef) && (
            <div className="mb-3 flex flex-wrap gap-2">
              {drg && <span className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-sm font-semibold text-blue-700"><FileText className="h-4 w-4" />Drawing <span className="font-mono">{drg}</span></span>}
              {o?.ncProgramRef && <span className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-sm font-semibold text-blue-700"><FileCode className="h-4 w-4" />NC <span className="font-mono">{o.ncProgramRef}</span></span>}
            </div>
          )}
          {(setup !== null || cycle !== null) && (
            <div className="mb-3 grid grid-cols-2 gap-3">
              {setup !== null && <TimeTile icon={Timer} label="Setup time" value={setup} unit="min" />}
              {cycle !== null && <TimeTile icon={Clock} label="Cycle time" value={cycle} unit="min / pc" />}
            </div>
          )}
          {rest.length > 0 && (
            <div className="grid divide-y divide-slate-100 rounded-xl border border-slate-200 px-3 sm:grid-cols-2 sm:divide-y-0 sm:gap-x-6">
              {rest.map(([label, value]) => <FactRow key={label} icon={PROCESS_ICON[label]} label={label} value={value} mono />)}
            </div>
          )}
        </section>
      )}
    </div>
  )
}

function TimeTile({ icon: Icon, label, value, unit }: { icon: LucideIcon; label: string; value: number; unit: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <p className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500"><Icon className="h-3.5 w-3.5" />{label}</p>
      <p className="mt-1 tabular-nums"><span className="text-2xl font-bold text-slate-900">{value}</span><span className="ml-1 text-sm text-slate-500">{unit}</span></p>
    </div>
  )
}

/** Collapsible "Tools & checks": the tools and gauges of the step (the key facts are in JobFacts, on top). */
export function JobInfoPanel({ operation, drawingNo }: { operation: Operation | null; drawingNo: string | null }) {
  const [open, setOpen] = useState(false)
  if (!operation) return null
  const o = operation
  const summary = [drawingNo ?? o.drawingNo ? `Drg ${drawingNo ?? o.drawingNo}` : null, o.ncProgramRef ? `NC ${o.ncProgramRef}` : null,
    o.tools.length ? `${o.tools.length} tool${o.tools.length === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ')

  return (
    <div className="overflow-hidden rounded-xl border bg-white shadow-sm">
      <button type="button" className="flex min-h-[3.5rem] w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50" onClick={() => setOpen((v) => !v)}>
        <FileText className="h-5 w-5 text-primary" />
        <span className="font-semibold">Tools &amp; checks</span>
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{summary || 'tools, gauges'}</span>
        {open ? <ChevronUp className="h-5 w-5 text-muted-foreground" /> : <ChevronDown className="h-5 w-5 text-muted-foreground" />}
      </button>
      {open && (
        <div className="space-y-4 border-t p-4">
          {o.tools.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tools</p>
              <ul className="divide-y rounded-lg border text-sm">
                {o.tools.map((t, i) => (
                  <li key={`${t.code}-${i}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span>
                      {t.toolPosition && <span className="mr-2 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-white">{t.toolPosition}</span>}
                      <span className="font-mono font-semibold">{t.code}</span> {t.name}
                      {t.insertGrade ? <span className="text-muted-foreground"> · insert {t.insertGrade}</span> : null}
                      {t.specification ? <span className="text-muted-foreground"> · {t.specification}</span> : null}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {t.quantity > 1 ? `×${t.quantity}` : ''}{t.lifeRemaining !== null && t.lifeRemaining !== undefined ? ` · life left ${t.lifeRemaining}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {o.gauges.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Checks</p>
              <ul className="divide-y rounded-lg border text-sm">
                {o.gauges.map((g, i) => (
                  <li key={`${g.parameter}-${i}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span className="font-medium">{g.parameter}</span>
                    <span className="font-mono">
                      {g.nominalMm ?? ''}{g.tolerancePlusMm ? ` +${g.tolerancePlusMm}` : ''}{g.toleranceMinusMm ? ` −${String(g.toleranceMinusMm).replace(/^-/, '')}` : ''} {g.unit}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {[g.gaugeCode ?? g.gaugeName, g.checkFrequency].filter(Boolean).join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {o.notes && <p className="text-sm text-muted-foreground">{o.notes}</p>}
          {!o.tools.length && !o.gauges.length && !o.notes && (
            <p className="text-sm text-muted-foreground">No tools or checks recorded for this operation.</p>
          )}
        </div>
      )}
    </div>
  )
}
