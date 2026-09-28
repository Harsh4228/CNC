/**
 * AI NC program for one routing operation: pick machine + controller → generate → review → save
 * as a versioned NC program (linked to the operation) or download.
 */
import { useEffect, useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, Copy, Download, Save, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { AiProgress } from '@/components/shared/AiProgress'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, masterApi, runAiJob } from '@/lib/api'

const CONTROLLERS = ['FANUC', 'SIEMENS', 'HAAS', 'MAZAK', 'MITSUBISHI', 'HEIDENHAIN', 'OKUMA', 'OTHER']

type NcResult = {
  programNo: string
  programRef: string
  controller: string
  code: string
  toolList: Array<{ toolNo: string; description: string; offset: string | null; speed: string | null; feed: string | null }>
  workOffset: string
  setupNotes: string[]
  estimatedCycleTimeMin: number | null
  warnings: string[]
  machineId: string | null
  machineName: string | null
  dimensionCount: number
}

function guessController(make: string | null | undefined) {
  const up = (make ?? '').toUpperCase()
  return CONTROLLERS.find(c => c !== 'OTHER' && up.includes(c)) ?? (up.includes('SINUMERIK') ? 'SIEMENS' : 'FANUC')
}

export function NcProgramDialog({ op, itemCode, open, onOpenChange }: {
  op: any
  itemCode: string
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const qc = useQueryClient()
  const [machineId, setMachineId] = useState('')
  const [controller, setController] = useState('FANUC')
  const [programRef, setProgramRef] = useState('')
  const [result, setResult] = useState<NcResult | null>(null)
  const [code, setCode] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const [copied, setCopied] = useState(false)

  const { data: machines = [] } = useQuery({
    queryKey: ['machines-all'],
    queryFn: () => masterApi.getMachines({ page: 1, limit: 500 }),
    select: (d: any) => (Array.isArray(d) ? d : d?.items ?? []) as any[],
    enabled: open,
    staleTime: 5 * 60_000,
  })

  // Machines of this operation's type first
  const sorted = useMemo(() => {
    const t = (op.machineType ?? '').toUpperCase()
    return [...machines].filter(m => m.isActive !== false).sort((a, b) => Number(b.machineType === t) - Number(a.machineType === t))
  }, [machines, op.machineType])

  useEffect(() => {
    if (!open) return
    setProgramRef(op.ncProgramRef || `${itemCode}-OP${op.sequence}`)
    setResult(null)
    setCode('')
  }, [open, op.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || machineId || !sorted.length) return
    const first = sorted[0]
    if (first.machineType === (op.machineType ?? '').toUpperCase()) {
      setMachineId(first.id)
      setController(guessController(first.controllerMake))
    }
  }, [open, sorted]) // eslint-disable-line react-hooks/exhaustive-deps

  const generate = useMutation({
    mutationFn: () => {
      setElapsed(0)
      return runAiJob<NcResult>(
        () => engineeringApi.generateNcCode(op.id, { machineId: machineId || null, controller, programRef }),
        setElapsed,
      )
    },
    onSuccess: (r) => {
      setResult(r)
      setCode(r.code)
      if (r.machineId && !machineId) setMachineId(r.machineId)
    },
    onError: (e: any) => toast({ title: 'NC generation failed', description: e?.response?.data?.message ?? e?.message, variant: 'destructive' }),
  })

  const save = useMutation({
    mutationFn: () => engineeringApi.saveNcProgram(op.id, {
      machineId,
      programRef,
      code,
      controller,
      description: `Op ${op.sequence} ${op.operation?.name ?? ''}`.trim(),
      notes: `AI-generated (${controller})${result?.warnings.length ? ` — ${result.warnings.length} warning(s) to check` : ''}. Prove out before production.`,
    }),
    onSuccess: (r: any) => {
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      qc.invalidateQueries({ queryKey: ['item-nc-programs'] })
      qc.invalidateQueries({ queryKey: ['item-flow-status'] })
      toast({ title: `Saved ${r.programNo} v${r.version?.version ?? ''}`, description: 'Available under NC Programs.' })
      onOpenChange(false)
    },
    onError: (e: any) => toast({ title: 'Save failed', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  function download() {
    const ext = controller === 'SIEMENS' ? 'mpf' : controller === 'HEIDENHAIN' ? 'h' : 'nc'
    const blob = new Blob([code.replace(/\r?\n/g, '\r\n')], { type: 'text/plain' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${programRef || 'program'}.${ext}`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={`NC Program — Op ${op.sequence} ${op.operation?.name ?? ''}`}
      size="xl"
      footer={result ? (
        <>
          <Button variant="outline" size="sm" onClick={() => generate.mutate()} disabled={generate.isPending || save.isPending}>
            <Sparkles className="h-3.5 w-3.5 mr-1" />Regenerate
          </Button>
          <Button variant="outline" size="sm" onClick={download}><Download className="h-3.5 w-3.5 mr-1" />Download</Button>
          <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending || !machineId || !programRef.trim() || !code.trim()}
            title={!machineId ? 'Choose the machine this program runs on' : undefined}>
            <Save className="h-3.5 w-3.5 mr-1" />{save.isPending ? 'Saving…' : 'Save as NC Program'}
          </Button>
        </>
      ) : undefined}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <FormField label="Machine" hint={op.machineType ? `Routing says ${op.machineType}` : undefined}>
            <select
              value={machineId}
              onChange={e => {
                setMachineId(e.target.value)
                const m = machines.find(x => x.id === e.target.value)
                if (m) setController(guessController(m.controllerMake))
              }}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
            >
              <option value="">— choose machine —</option>
              {sorted.map(m => (
                <option key={m.id} value={m.id}>{m.code} — {m.name} ({m.machineType}{m.controllerMake ? `, ${m.controllerMake}` : ''})</option>
              ))}
            </select>
          </FormField>
          <FormField label="Controller">
            <select value={controller} onChange={e => setController(e.target.value)} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
              {CONTROLLERS.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </FormField>
          <FormField label="Program No. (MES)">
            <Input value={programRef} onChange={e => setProgramRef(e.target.value)} className="font-mono" />
          </FormField>
        </div>

        {!result && !generate.isPending && (
          <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground space-y-2">
            <p>AI writes the program from the drawing, this operation's linked dimensions, cutting data and work instructions, and the operations before it.</p>
            <Button onClick={() => generate.mutate()} className="bg-purple-600 hover:bg-purple-700 text-white">
              <Sparkles className="h-4 w-4 mr-1" />Generate NC Program
            </Button>
          </div>
        )}

        {generate.isPending && <AiProgress label="Writing the NC program…" elapsedSec={elapsed} />}

        {result && (
          <>
            <div className="flex items-center gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              AI-generated program. Verify in simulation and prove out with single block and reduced rapid before running production.
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono bg-muted rounded px-2 py-0.5">{result.programNo}</span>
              <span className="text-muted-foreground">{result.controller}</span>
              {result.machineName && <span className="text-muted-foreground">· {result.machineName}</span>}
              <span className="text-muted-foreground">· Work offset {result.workOffset}</span>
              {result.estimatedCycleTimeMin != null && <span className="text-muted-foreground">· ~{result.estimatedCycleTimeMin} min cycle</span>}
              <span className="text-muted-foreground">· {result.dimensionCount} linked dimension{result.dimensionCount === 1 ? '' : 's'}</span>
              <Button variant="outline" size="sm" className="ml-auto h-7 text-xs gap-1"
                onClick={() => { navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 2000) }}>
                {copied ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>

            <textarea
              value={code}
              onChange={e => setCode(e.target.value)}
              spellCheck={false}
              className="h-80 w-full rounded-md bg-gray-950 p-3 font-mono text-xs leading-relaxed text-green-300 focus:outline-none focus:ring-2 focus:ring-primary"
            />

            {result.warnings.length > 0 && (
              <div className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800 space-y-0.5">
                <p className="font-medium">Assumptions to check before running:</p>
                {result.warnings.map((w, i) => <p key={i} className="flex gap-1"><AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />{w}</p>)}
              </div>
            )}

            {result.toolList.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">Tool List</p>
                <table className="w-full text-xs">
                  <thead><tr className="border-b text-left text-muted-foreground">
                    <th className="pb-1">Tool</th><th className="pb-1">Description</th><th className="pb-1">Offset</th><th className="pb-1">Speed</th><th className="pb-1">Feed</th>
                  </tr></thead>
                  <tbody className="divide-y">
                    {result.toolList.map((t, i) => (
                      <tr key={i}>
                        <td className="py-1 font-mono">{t.toolNo}</td><td className="py-1">{t.description}</td>
                        <td className="py-1 font-mono">{t.offset ?? '—'}</td><td className="py-1">{t.speed ?? '—'}</td><td className="py-1">{t.feed ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {result.setupNotes.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">Setup Notes</p>
                <ul className="space-y-0.5 text-xs">{result.setupNotes.map((n, i) => <li key={i}>• {n}</li>)}</ul>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
