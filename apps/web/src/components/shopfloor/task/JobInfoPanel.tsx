import { useState } from 'react'
import { ChevronDown, ChevronUp, FileText } from 'lucide-react'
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

/**
 * Always visible, at the top of the task screen: the instructions and the key facts of the step (drawing, NC program,
 * fixture, setup and cycle time, cutting data, coolant, finish, inspection). Tools and checks stay in JobInfoPanel.
 */
/** On a phone only the first facts show (drawing, NC program, fixture, setup) until "Show all" is pressed */
const PHONE_FACTS = 4

export function JobFacts({ operation, drawingNo }: { operation: Operation | null; drawingNo: string | null }) {
  const [all, setAll] = useState(false)
  if (!operation) return null
  const o = operation
  const shown = factsOf(o, drawingNo)
  if (!shown.length) return null
  return (
    <div className="space-y-3 rounded-xl border bg-white p-3 shadow-sm sm:p-4">
      {shown.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {shown.map(([label, value], i) => (
              <div key={label} className={cn('rounded-lg border p-2.5', label === 'Drawing no.' || label === 'NC program' ? 'border-blue-200 bg-blue-50' : 'bg-slate-50',
                i >= PHONE_FACTS && !all && 'hidden sm:block')}>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
                <p className="mt-0.5 break-words font-mono font-semibold">{value}</p>
              </div>
            ))}
          </div>
          {shown.length > PHONE_FACTS && (
            <button type="button" onClick={() => setAll((v) => !v)} className="flex h-11 w-full items-center justify-center gap-1 rounded-lg border text-sm font-semibold text-primary sm:hidden">
              {all ? <><ChevronUp className="h-4 w-4" />Show less</> : <><ChevronDown className="h-4 w-4" />Show all {shown.length} details</>}
            </button>
          )}
        </>
      )}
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
