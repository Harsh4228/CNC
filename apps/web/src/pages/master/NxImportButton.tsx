/**
 * Import from NX — one button on the item's Routing tab.
 *   1. Pick the file: the NX export (.json) that the SpindleIQ journal writes in NX (setups, operations, tools, feeds,
 *      machining times), or the NX part (.prt) itself (the tools and NC programs it names).
 *   2. Review the proposed steps: machine type, setup / cycle / load time and each tool (matched to the tool master or
 *      added to it). Nothing is saved yet.
 *   3. Save replaces the item's routing steps, in one go (the routing goes back to Draft).
 * What NX did not give stays empty and the notes say so — no number is invented.
 */
import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Download, FileUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { StatTile } from '@/components/shared/StatTile'
import { useEditAction } from '@/components/shared/editModeContext'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import type { NxGrouping, NxPreview, NxStep, NxStepInput } from '@/lib/api/engineering'
import { confirmAction } from '@/lib/confirmAction'
import { errorText } from '@/lib/errors'

const sizeText = (t: { diameterMm: number | null; cornerRadiusMm: number | null; lengthMm: number | null }) =>
  [t.diameterMm ? `Ø${t.diameterMm}` : null, t.cornerRadiusMm ? `R${t.cornerRadiusMm}` : null, t.lengthMm ? `L${t.lengthMm}` : null].filter(Boolean).join(' ')

/** "" → null, else the number (minutes) */
const minutesOf = (text: string): number | null => {
  if (text.trim() === '') return null
  const n = Number(text.replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? n : null
}

function StepCard({ step, index, machineTypes, toolMatches, onChange }: {
  step: NxStep
  index: number
  machineTypes: NxPreview['machineTypes']
  toolMatches: NxPreview['toolMatches']
  onChange: (patch: Partial<NxStep>) => void
}) {
  return (
    <section className="space-y-3 rounded-lg border bg-card p-4" aria-label={`Step ${index + 1}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-base font-semibold">Step {index + 1} · {step.operationName}</h4>
        <Badge variant="outline" className="max-w-full truncate" title={step.nxSetup}>NX setup {step.nxSetup}</Badge>
        {step.programs.length > 0 && <span className="text-xs text-muted-foreground">{step.programs.length} NC program{step.programs.length === 1 ? '' : 's'}</span>}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <FormField label="Machine type">
          <Select value={step.machineType ?? ''} onValueChange={v => onChange({ machineType: v || null })}>
            <SelectTrigger><SelectValue placeholder="Pick the machine type" /></SelectTrigger>
            <SelectContent>{machineTypes.map(t => <SelectItem key={t.code} value={t.code}>{t.name}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
        <FormField label="Setup time (min)" hint={step.setupTimeFrom === 'RECORDED' ? 'Median of your recorded setups' : 'Standard allowance — adjust'}>
          <Input inputMode="decimal" defaultValue={step.setupTimeMin ?? ''} onChange={e => onChange({ setupTimeMin: minutesOf(e.target.value) })} />
        </FormField>
        <FormField label="Cycle time (min / piece)" hint={step.cycleTimeMin == null ? 'NX gave no machining time — enter it' : `${step.cuttingMin} min cutting + ${step.toolChangeMin} min tool changes`}>
          <Input inputMode="decimal" defaultValue={step.cycleTimeMin ?? ''} onChange={e => onChange({ cycleTimeMin: minutesOf(e.target.value) })} />
        </FormField>
        <FormField label="Load / unload (min)" hint="One piece, machine waiting">
          <Input inputMode="decimal" defaultValue={step.loadUnloadTimeMin ?? ''} onChange={e => onChange({ loadUnloadTimeMin: minutesOf(e.target.value) })} />
        </FormField>
      </div>

      {step.operations.length > 0 && (
        <details className="rounded-md border text-sm">
          <summary className="cursor-pointer px-3 py-2 text-xs text-muted-foreground">
            {step.operations.length} NX operation{step.operations.length === 1 ? '' : 's'}, {step.timedOperations} with a machining time — show them
          </summary>
          <ul className="max-h-64 divide-y overflow-y-auto border-t">
            {step.operations.map((o, i) => (
              <li key={`${o.name}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5">
                <span className="w-6 shrink-0 tabular-nums text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate font-medium" title={o.name}>{o.name}</span>
                {o.tool && <span className="text-muted-foreground">{o.tool}</span>}
                {o.detail && <span className="tabular-nums text-muted-foreground">{o.detail}</span>}
                <span className="w-16 text-right tabular-nums">{o.toolpathMin != null ? `${Math.round(o.toolpathMin * 100) / 100} min` : '—'}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div>
        <p className="mb-1 text-sm font-medium">Tools in order of use ({step.tools.length})</p>
        {step.tools.length === 0
          ? <p className="text-sm text-muted-foreground">No tools in this setup.</p>
          : (
            <ul className="divide-y rounded-md border text-sm">
              {step.tools.map((t, i) => {
                const hit = toolMatches[t.name]
                return (
                  <li key={t.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                    <span className="w-8 shrink-0 tabular-nums text-muted-foreground">{t.number ? `T${t.number}` : `#${i + 1}`}</span>
                    <span className="min-w-0 flex-1 truncate font-medium" title={t.name}>{t.name}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {sizeText(t) || 'no size'}{t.sizeFrom === 'NAME' ? ' (from the name)' : ''}
                    </span>
                    {t.cuttingSpeedMmin != null && <span className="tabular-nums text-muted-foreground">{t.cuttingSpeedMmin} m/min · {t.feedMmRev} mm/rev</span>}
                    {hit ? <Badge variant="success" title={hit.name}>In tool master · {hit.code}</Badge> : <Badge variant="info">Added to tool master</Badge>}
                  </li>
                )
              })}
            </ul>
          )}
      </div>
    </section>
  )
}

export function NxImportButton({ itemId }: { itemId: string }) {
  const qc = useQueryClient()
  const withEdit = useEditAction()
  const fileInput = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<NxPreview | null>(null)
  const [steps, setSteps] = useState<NxStep[]>([])
  const [failed, setFailed] = useState<string | null>(null)
  /** The chosen file, kept so the same file can be cut into steps the other way without choosing it again */
  const [file, setFile] = useState<File | null>(null)

  const close = () => { setOpen(false); setPreview(null); setSteps([]); setFailed(null); setFile(null) }

  const read = useMutation({
    mutationFn: ({ file: f, groupBy }: { file: File; groupBy?: NxGrouping }) => engineeringApi.previewNxImport(itemId, f, groupBy),
    onSuccess: (p, vars) => { setFile(vars.file); setPreview(p); setSteps(p.proposal.steps); setFailed(null) },
    onError: (e) => { setPreview(null); setFailed(errorText(e) ?? 'The file could not be read.') },
  })

  const journal = useMutation({
    mutationFn: () => engineeringApi.downloadNxJournal(),
    onSuccess: ({ blob, fileName }) => {
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = fileName
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      toast({ title: 'NX journal downloaded', description: 'In NX: open the part, Tools > Journal > Play > this file. Upload the .json it writes next to the part.' })
    },
    onError: (e) => toast({ title: 'Could not download the journal', description: errorText(e), variant: 'destructive' }),
  })

  const save = useMutation({
    mutationFn: () => {
      const body: NxStepInput[] = steps.map(({ nxSetup, machineType, setupTimeMin, cycleTimeMin, loadUnloadTimeMin, workInstructions, tools }) => ({
        nxSetup, machineType, setupTimeMin, cycleTimeMin, loadUnloadTimeMin, workInstructions,
        tools: tools.map(({ sizeFrom: _from, ...t }) => t),
      }))
      return engineeringApi.confirmNxImport(itemId, { source: preview?.proposal.source === 'PART_FILE' ? 'part file' : 'NX export', steps: body })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      qc.invalidateQueries({ queryKey: ['item-routing-ops', itemId] })
      qc.invalidateQueries({ queryKey: ['operations-master'] })
      qc.invalidateQueries({ queryKey: ['item', itemId] })
      qc.invalidateQueries({ queryKey: ['item-flow-status', itemId] })
      toast({ title: 'Routing made from NX', description: 'It is a Draft until approved. Check the times and tools, then approve it.' })
      close()
    },
    onError: (e) => toast({ title: 'Could not save the routing', description: errorText(e), variant: 'destructive' }),
  })

  const onSave = async () => {
    if (preview && preview.currentSteps > 0 && !(await confirmAction(`Replace the ${preview.currentSteps} step${preview.currentSteps === 1 ? '' : 's'} of this routing with the ${steps.length} from NX? The routing goes back to Draft.`))) return
    save.mutate()
  }

  const p = preview?.proposal
  const toolCount = new Set(steps.flatMap(s => s.tools.map(t => t.name))).size
  const newTools = preview ? [...new Set(steps.flatMap(s => s.tools.map(t => t.name)))].filter(n => !preview.toolMatches[n]).length : 0
  const missingMachine = steps.some(s => !s.machineType)

  return (
    <>
      <Button size="sm" variant="outline" onClick={withEdit(() => setOpen(true))}>
        <FileUp className="mr-1 h-3 w-3" />Import from NX
      </Button>
      <input ref={fileInput} type="file" accept=".prt,.json" className="sr-only" aria-label="NX export or NX part file"
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) read.mutate({ file: f }) }} />

      <Modal open={open} onOpenChange={v => { if (!v && !save.isPending) close() }} size="xl"
        title="Import the routing from NX"
        description="Setups, tools and times from your NX CAM work. Nothing is saved until you press Save routing."
        footer={(
          <>
            <Button variant="outline" size="sm" disabled={save.isPending} onClick={close}>Cancel</Button>
            {preview && (
              <Button size="sm" disabled={save.isPending || !steps.length || missingMachine}
                title={missingMachine ? 'Pick the machine type of every step' : undefined} onClick={() => void onSave()}>
                {save.isPending ? 'Saving…' : 'Save routing'}
              </Button>
            )}
          </>
        )}>
        <div className="space-y-4 text-sm">
          {!preview && (
            <div className="space-y-3">
              <div className="rounded-lg border bg-card p-4 space-y-2">
                <p className="font-semibold">Best way: the SpindleIQ journal (reads any NX part exactly)</p>
                <p className="text-muted-foreground">
                  NX itself writes out the setups, every operation with its tool, feeds, depth and machining time. Nothing is guessed.
                </p>
                <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
                  <li>Get the NX journal (a small .py file).</li>
                  <li>In NX open the part, then Tools &gt; Journal &gt; Play, pick the file and Run.</li>
                  <li>It writes <span className="font-mono">partname_spindleiq_cam.json</span> next to the part. Choose that file here.</li>
                </ol>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" disabled={journal.isPending} onClick={() => journal.mutate()}>
                    <Download className="mr-1 h-3.5 w-3.5" />Get the NX journal
                  </Button>
                  <Button size="sm" disabled={read.isPending} onClick={() => fileInput.current?.click()}>
                    <FileUp className="mr-1 h-3.5 w-3.5" />{read.isPending ? 'Reading…' : 'Choose the NX file (.json or .prt)'}
                  </Button>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Quick way, no journal: choose the <b>.prt</b> part file. It gives the tools with their lengths, the numbered operations with the tool their
                name points at, and each operation&apos;s speed, feed and machining time — all in <b>one step</b>, because a .prt does not say which setup an
                operation is in. You split it into setups yourself.
              </p>
              {failed && (
                <Alert variant="destructive">
                  <AlertDescription className="space-y-1">
                    <p className="font-semibold">The file was not read. Nothing was changed.</p>
                    <p>{failed}</p>
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )}

          {preview && p && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatTile label="Steps" value={steps.length} hint={p.source === 'EXPORT' ? (p.grouping?.used === 'program' ? 'One per NC program' : 'One per NX setup') : 'From the part file'} />
                <StatTile label="Tools" value={toolCount} hint={newTools ? `${newTools} new for the tool master` : 'All in the tool master'} tone={newTools ? 'info' : 'success'} />
                <StatTile label="Cycle time" value={steps.some(s => s.cycleTimeMin != null) ? steps.reduce((n, s) => n + (s.cycleTimeMin ?? 0), 0).toFixed(1) : '—'} unit={steps.some(s => s.cycleTimeMin != null) ? 'min' : undefined} hint="All steps, per piece" />
                <StatTile label="NX file" value={p.source === 'EXPORT' ? 'Export' : 'Part file'} hint={[p.partName, p.nxVersion].filter(Boolean).join(' · ') || undefined} />
              </div>

              {p.notes.length > 0 && (
                <Alert>
                  <AlertDescription>
                    <ul className="space-y-1" aria-label="Notes">{p.notes.map(n => <li key={n}>{n}</li>)}</ul>
                  </AlertDescription>
                </Alert>
              )}
              {p.grouping && p.grouping.options.every(o => o.steps > 0) && p.grouping.options[0].steps !== p.grouping.options[1].steps && file && (
                <div className="max-w-sm">
                  <FormField label="Cut into steps by" hint="Choosing again starts the review again; what you typed is not kept">
                    <Select value={p.grouping.used} disabled={read.isPending}
                      onValueChange={v => read.mutate({ file, groupBy: v as NxGrouping })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {p.grouping.options.map(o => (
                          <SelectItem key={o.value} value={o.value}>{o.value === 'setup' ? 'NX setup (MCS)' : 'NC program'} — {o.steps} step{o.steps === 1 ? '' : 's'}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormField>
                </div>
              )}
              {preview.currentSteps > 0 && (
                <p className="rounded-md bg-muted/50 px-3 py-2 text-muted-foreground">
                  This item already has {preview.currentSteps} routing step{preview.currentSteps === 1 ? '' : 's'}: saving replaces them.
                </p>
              )}

              {steps.length === 0
                ? <p className="text-muted-foreground">There is nothing to import from this file.</p>
                : steps.map((s, i) => (
                  <StepCard key={`${s.nxSetup}-${i}`} step={s} index={i} machineTypes={preview.machineTypes} toolMatches={preview.toolMatches}
                    onChange={patch => setSteps(all => all.map((x, j) => (j === i ? { ...x, ...patch } : x)))} />
                ))}

              <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => { setPreview(null); setSteps([]) }}>Choose another file</Button>
            </>
          )}
        </div>
      </Modal>
    </>
  )
}
