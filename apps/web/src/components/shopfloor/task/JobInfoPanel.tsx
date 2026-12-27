import { useState } from 'react'
import { frequencyText } from '@/lib/checkFrequency'
import { ChevronDown, ChevronUp, FileText } from 'lucide-react'
import { cn, getFileUrl } from '@/lib/utils'
import { formatStepTime } from '@/lib/stepTime'
import { HEADER_GRID } from './taskUi'
import type { TaskDetail } from '@/types/production'

type Operation = NonNullable<TaskDetail['operation']>

const num = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? null : Number(v))

/** The step's key facts, in the order the operator reads them; empty ones are left out */
const factsOf = (o: Operation, drawingNo: string | null) => {
  const facts: [string, string | null][] = [
    ['Drawing no.', drawingNo ?? o.drawingNo],
    ['NC program', o.ncProgramRef ? `${o.ncProgramRef}${o.ncVersion ? ` v${o.ncVersion}` : ''}` : null],
    ['Fixture', o.fixtureCode],
    ['Setup time', num(o.setupTimeMin) !== null ? `${num(o.setupTimeMin)} min` : null],
    ['Cycle time', num(o.cycleTimeMin) ? `${formatStepTime(o.cycleTimeMin)} / pc` : null],
    ['Load time', num(o.loadUnloadTimeMin) ? `${formatStepTime(o.loadUnloadTimeMin)} / pc` : null],
    ['Unload time', num(o.unloadTimeMin) ? `${formatStepTime(o.unloadTimeMin)} / pc` : null],
    ['Measuring', num(o.measureTimeMin) ? `${formatStepTime(o.measureTimeMin)} / pc` : null],
    ['Quantity check', o.qtyCheckEvery ? `Every ${o.qtyCheckEvery} pcs` : null],
    ['Usual batch', o.usualBatch ? `${o.usualBatch} pcs` : null],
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

export function JobFacts({ operation, drawingNo, compact, header, trailing }: { operation: Operation | null; drawingNo: string | null; compact?: boolean; header?: boolean; trailing?: React.ReactNode }) {
  const [all, setAll] = useState(false)
  if (!operation) return null
  const o = operation
  // In the job screen's header the drawing no. is already on the line above
  const shown = factsOf(o, drawingNo).filter(([label]) => !header || label !== 'Drawing no.')
  const files = ([['Drawing', o.drawingFile ?? o.partDrawingFile], ['3D model', o.partModelFile], ['Setup sheet', o.setupSheetFile], ['Fixture photo', o.fixturePhotoFile]] as const)
    .map(([label, path]) => [label, getFileUrl(path)] as const)
    .filter((f): f is readonly [typeof f[0], string] => !!f[1])
  if (!shown.length && !files.length && !trailing) return null
  // A new NC program on its first run: the setter proves it out (dry run, single block) and the first-off proves it
  const proveOut = o.ncVersionStatus === 'DRAFT' && (
    <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
      Prove-out run — NC program{o.ncVersion ? ` v${o.ncVersion}` : ''} runs on the machine for the first time: dry run, then single block with reduced rapid and feed. The first-off approval proves the program.
    </p>
  )
  // Task screen: one row of small chips (the main facts + files), so the screen fits without scrolling
  if (compact) {
    const fixture = shown.find(([label]) => label === 'Fixture')
    const others = shown.filter(([label]) => label !== 'Fixture')
    return (
      <div className="space-y-1.5">
      {proveOut}
      <div className={cn('flex flex-wrap items-center gap-x-6 gap-y-2', header && HEADER_GRID)}>
        {/* The fixture is an instruction: it gets its own highlighted box, then the times as label-over-value columns */}
        <div className={cn('min-w-0', header && 'lg:pl-16 lg:pr-5')}>
          {fixture && (
            <div className="flex min-w-0 items-center gap-3 rounded-lg border-2 border-amber-300 bg-amber-50 px-3 py-1.5 text-amber-900">
              <span className="shrink-0 text-2xs font-bold uppercase tracking-wide">Fixture</span>
              <span className="min-w-0 break-words text-sm font-semibold" title={fixture[1]}>{fixture[1]}</span>
            </div>
          )}
        </div>
        {Array.from({ length: header ? 5 : 4 }, (_, i) => others[i] ?? null).map((f, i) => f ? (
          <div key={f[0]} title={String(f[1])} className="min-w-0 border-l border-border pl-5">
            <p className="truncate text-2xs font-bold uppercase tracking-wide text-muted-foreground">{f[0]}</p>
            <p className="truncate font-mono text-lg font-bold leading-tight">{f[1]}</p>
          </div>
        ) : <div key={`empty-${i}`} className="border-l border-border pl-5"><p className="text-2xs text-transparent" aria-hidden>.</p><p className="font-mono text-lg font-bold leading-tight text-muted-foreground">—</p></div>)}
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          {files.map(([label, url]) => (
            <a key={label} href={url} target="_blank" rel="noreferrer" className="inline-flex h-14 items-center gap-2 rounded-lg border-2 border-border bg-card px-4 text-base font-bold text-foreground hover:bg-muted">
              <FileText className="h-5 w-5" />{label}
            </a>
          ))}
          {trailing}
        </div>
      </div>
      </div>
    )
  }
  return (
    <div className="space-y-3 rounded-xl border bg-card p-3 shadow-sm sm:p-4">
      {proveOut}
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {files.map(([label, url]) => (
            <a key={label} href={url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 text-sm font-medium text-primary hover:bg-primary/10">
              <FileText className="h-4 w-4" />{label}
            </a>
          ))}
        </div>
      )}
      {shown.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {shown.map(([label, value], i) => (
              <div key={label} className={cn('rounded-lg border p-2.5', label === 'Drawing no.' || label === 'NC program' ? 'border-blue-200 bg-blue-50' : 'bg-muted/50',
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
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <button type="button" className="flex min-h-[3.5rem] w-full items-center gap-3 px-4 py-3 text-left hover:bg-accent/50" onClick={() => setOpen((v) => !v)}>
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
                      {[g.gaugeCode ?? g.gaugeName ?? g.notes, frequencyText(g.checkFrequency)].filter(Boolean).join(' · ')}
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
