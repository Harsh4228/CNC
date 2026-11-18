import { DataTable } from '@/components/shared/DataTable'
/**
 * NC program for one routing operation — three ways to create a version:
 *   AI       → generate from the drawing / linked dimensions / cutting data → review → save
 *   Write    → type or paste the program in the editor → save
 *   Upload   → the file from your CAM software (.nc / .mpf / .tap …)
 * Every new version is a DRAFT: prove it out on the machine (Mark Proven), then Release it to the shop floor.
 * The program is for the operation's machine TYPE + controller; a specific machine is optional.
 */
import { useEffect, useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, Copy, Download, ExternalLink, Save, Sparkles, Upload, PenLine, History } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { usePermissions } from '@/hooks/usePermissions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { AiProgress } from '@/components/shared/AiProgress'
import { NcVersionList, type NcVersion } from '@/components/engineering/NcVersionList'
import { useEditMode } from '@/components/shared/EditMode'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, masterApi, runAiJob } from '@/lib/api'

const CONTROLLERS = ['FANUC', 'SIEMENS', 'HAAS', 'MAZAK', 'MITSUBISHI', 'HEIDENHAIN', 'OKUMA', 'OTHER']
const NC_ACCEPT = '.nc,.mpf,.spf,.h,.tap,.ngc,.cnc,.eia,.iso,.min,.ptp,.txt'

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

const errMsg = (e: any) => e?.response?.data?.message ?? e?.message

export function NcProgramDialog({ op, itemCode, open, onOpenChange }: {
  op: any
  itemCode: string
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const qc = useQueryClient()
  const { editing } = useEditMode()
  const [tab, setTab] = useState('ai')
  const [machineId, setMachineId] = useState('')
  const [controller, setController] = useState('FANUC')
  const [programRef, setProgramRef] = useState('')
  const [result, setResult] = useState<NcResult | null>(null)
  const [code, setCode] = useState('')
  const [manualCode, setManualCode] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [uploadNotes, setUploadNotes] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const [copied, setCopied] = useState(false)

  const { data: machines = [], isLoading: machinesLoading } = useQuery({
    queryKey: ['machines-all'],
    queryFn: () => masterApi.getMachines({ page: 1, limit: 500 }),
    select: (d: any) => (Array.isArray(d) ? d : d?.items ?? []) as any[],
    enabled: open,
    staleTime: 5 * 60_000,
  })

  // The program of this operation (if any) with its versions
  const { data: program } = useQuery({
    queryKey: ['op-nc-program', op.id],
    queryFn: async () => {
      const list = await engineeringApi.getNCPrograms({ routingOperationId: op.id, pageSize: 5 })
      const first = (list?.items ?? [])[0]
      return first ? engineeringApi.getNCProgram(first.id) : null
    },
    enabled: open,
  })
  const versions: NcVersion[] = program?.versions ?? []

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
    setManualCode('')
    setFile(null)
    setUploadNotes('')
    setMachineId('')
    setTab(editing ? 'ai' : 'versions')
  }, [open, op.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (program?.controller) setController(program.controller)
    else if (sorted[0] && sorted[0].machineType === (op.machineType ?? '').toUpperCase()) setController(guessController(sorted[0].controllerMake))
  }, [program?.id, sorted.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const afterSave = (r: any, how: string) => {
    qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
    qc.invalidateQueries({ queryKey: ['op-nc-program', op.id] })
    qc.invalidateQueries({ queryKey: ['nc-programs'] })
    qc.invalidateQueries({ queryKey: ['item-flow-status'] })
    toast({ title: `${how}: ${r.programNo} v${r.version?.version ?? ''} (draft)`, description: 'Prove it out on the machine, then release it.' })
    setTab('versions')
  }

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
    },
    onError: (e: any) => toast({ title: 'NC generation failed', description: errMsg(e), variant: 'destructive' }),
  })

  const saveCode = useMutation({
    mutationFn: ({ text, source }: { text: string; source: 'AI' | 'MANUAL' }) => engineeringApi.saveNcProgram(op.id, {
      machineId: machineId || null,
      programRef,
      code: text,
      controller,
      source,
      description: `Op ${op.sequence} ${op.operation?.name ?? ''}`.trim(),
      notes: source === 'AI'
        ? `AI-generated (${controller})${result?.warnings.length ? ` — ${result.warnings.length} warning(s) to check` : ''}. Prove out before release.`
        : `Written in the editor (${controller}). Prove out before release.`,
    }),
    onSuccess: (r: any, v) => afterSave(r, v.source === 'AI' ? 'Saved' : 'Saved'),
    onError: (e: any) => toast({ title: 'Save failed', description: errMsg(e), variant: 'destructive' }),
  })

  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData()
      fd.append('routingOperationId', op.id)
      fd.append('programNo', programRef)
      fd.append('controller', controller)
      if (machineId) fd.append('machineId', machineId)
      if (uploadNotes) fd.append('notes', uploadNotes)
      fd.append('file', file!)
      return engineeringApi.uploadNCProgram(fd)
    },
    onSuccess: (r: any) => { setFile(null); setUploadNotes(''); afterSave(r, 'Uploaded') },
    onError: (e: any) => toast({ title: 'Upload failed', description: errMsg(e), variant: 'destructive' }),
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

  const ready = !!programRef.trim()
  const released = versions.find(v => v.status === 'RELEASED')

  // The full workflow page (setup plan → code → simulation → prove-out, Download for NX, Edit as new version):
  // the open draft, else the released / latest version, else a new draft is started
  const navigate = useNavigate()
  const canEdit = usePermissions().can('engineering.edit')
  const live = versions.filter(v => v.status !== 'OBSOLETE').sort((a, b) => b.version - a.version)
  const target = live.find(v => v.status === 'DRAFT') ?? released ?? live[0] ?? null
  const openVersion = (programId: string, versionId: string) => {
    onOpenChange(false)
    navigate(`/engineering/nc-programs/${programId}/versions/${versionId}`)
  }
  const startWorkflow = useMutation({
    mutationFn: () => engineeringApi.startNcWorkflow(op.id, { programNo: programRef.trim(), controller, machineId: machineId || null }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['op-nc-program', op.id] })
      qc.invalidateQueries({ queryKey: ['nc-programs'] })
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      openVersion(r.programId, r.versionId)
    },
    onError: (e: any) => toast({ title: 'Could not start the NC workflow', description: errMsg(e), variant: 'destructive' }),
  })

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={`NC Program — Op ${op.sequence} ${op.operation?.name ?? ''}`}
      description={released ? `Shop floor uses v${released.version}. New versions start as drafts.` : 'New versions start as drafts: prove out, then release.'}
      size="xl"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <FormField label="Program No. (MES)" required>
            <Input value={programRef} onChange={e => setProgramRef(e.target.value)} className="font-mono" />
          </FormField>
          <FormField label="Controller">
            <select value={controller} onChange={e => setController(e.target.value)} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
              {CONTROLLERS.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </FormField>
          <FormField label="Machine (optional)" hint={op.machineType ? `For any ${op.machineType}; pick one only if proven on it` : undefined}>
            <select
              value={machineId}
              disabled={machinesLoading}
              onChange={e => {
                setMachineId(e.target.value)
                const m = machines.find(x => x.id === e.target.value)
                if (m) setController(guessController(m.controllerMake))
              }}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
            >
              <option value="">{machinesLoading ? 'Loading machines…' : `Any ${op.machineType ?? 'machine'}`}</option>
              {sorted.map(m => (
                <option key={m.id} value={m.id}>{m.code} — {m.name} ({m.machineType}{m.controllerMake ? `, ${m.controllerMake}` : ''})</option>
              ))}
            </select>
          </FormField>
        </div>

        {/* The way to work: the full workflow page for this step */}
        <div className="flex flex-col gap-3 rounded-lg border-2 border-primary/40 bg-primary/5 p-3 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-semibold">NC workflow for this step</p>
            <p className="text-xs text-muted-foreground">
              Setup plan → code (CAM file from NX, AI or editor) → simulation → prove-out → release.
              The page also has <b>Download for NX</b>, <b>Edit code</b> and <b>Edit as new version</b>.
            </p>
            {target && (
              <p className="mt-1 text-xs">
                {target.status === 'DRAFT' ? `Open draft: v${target.version}` : `Current: v${target.version} (${target.status.toLowerCase()})`}
              </p>
            )}
          </div>
          {target && program ? (
            <Button className="shrink-0" onClick={() => openVersion(program.id, target.id)}>
              <ExternalLink className="mr-1.5 h-4 w-4" />Open NC workflow
            </Button>
          ) : (
            <Button className="shrink-0" disabled={!canEdit || !ready || startWorkflow.isPending}
              title={!canEdit ? 'Needs the engineering edit permission' : !ready ? 'Enter the program number above' : undefined}
              onClick={() => startWorkflow.mutate()}>
              <ExternalLink className="mr-1.5 h-4 w-4" />{startWorkflow.isPending ? 'Starting…' : 'Start NC workflow'}
            </Button>
          )}
        </div>

        {editing && (
          <p className="text-xs text-muted-foreground">Or put code in quickly, without a setup plan:</p>
        )}
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            {/* View mode (item page): only the versions; creating a version needs Edit */}
            {editing && <>
              <TabsTrigger value="ai"><Sparkles className="mr-1 h-3.5 w-3.5" />AI</TabsTrigger>
              <TabsTrigger value="write"><PenLine className="mr-1 h-3.5 w-3.5" />Write / Paste</TabsTrigger>
              <TabsTrigger value="upload"><Upload className="mr-1 h-3.5 w-3.5" />Upload file</TabsTrigger>
            </>}
            <TabsTrigger value="versions"><History className="mr-1 h-3.5 w-3.5" />Versions{versions.length ? ` (${versions.length})` : ''}</TabsTrigger>
          </TabsList>

          {/* ── AI ── */}
          <TabsContent value="ai" className="mt-3 space-y-3">
            {!result && !generate.isPending && (
              <div className="space-y-2 rounded-md border border-dashed p-4 text-sm text-muted-foreground">
                <p>AI writes the program from the drawing, this operation's linked dimensions, cutting data and work instructions, and the operations before it.</p>
                <Button onClick={() => generate.mutate()} className="bg-purple-600 text-white hover:bg-purple-700">
                  <Sparkles className="mr-1 h-4 w-4" />Generate NC Program
                </Button>
              </div>
            )}
            {generate.isPending && <AiProgress label="Writing the NC program…" elapsedSec={elapsed} />}
            {result && (
              <>
                <div className="flex items-center gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  AI-generated program. Verify in simulation and prove out with single block and reduced rapid before releasing.
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded bg-muted px-2 py-0.5 font-mono">{result.programNo}</span>
                  <span className="text-muted-foreground">{result.controller}</span>
                  {result.machineName && <span className="text-muted-foreground">· {result.machineName}</span>}
                  <span className="text-muted-foreground">· Work offset {result.workOffset}</span>
                  {result.estimatedCycleTimeMin != null && <span className="text-muted-foreground">· ~{result.estimatedCycleTimeMin} min cycle</span>}
                  <span className="text-muted-foreground">· {result.dimensionCount} linked dimension{result.dimensionCount === 1 ? '' : 's'}</span>
                  <Button variant="outline" size="sm" className="ml-auto h-7 gap-1 text-xs"
                    onClick={() => { navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 2000) }}>
                    {copied ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                </div>
                <textarea
                  value={code}
                  onChange={e => setCode(e.target.value)}
                  spellCheck={false}
                  className="h-72 w-full rounded-md bg-gray-950 p-3 font-mono text-xs leading-relaxed text-green-300 focus:outline-none focus:ring-2 focus:ring-primary"
                />
                {result.warnings.length > 0 && (
                  <div className="space-y-0.5 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                    <p className="font-medium">Assumptions to check before running:</p>
                    {result.warnings.map((w, i) => <p key={i} className="flex gap-1"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{w}</p>)}
                  </div>
                )}
                {result.toolList.length > 0 && (
                  <div>
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tool List</p>
                    <DataTable<NonNullable<NonNullable<typeof result>['toolList']>[number], unknown> tableId="pages-master-nc-program-dialog-detail-1" data={result.toolList ?? []} columns={[
                        {
                            id: 'toolNo', header: "Tool", accessorFn: (t, index) => t?.toolNo, cell: ({ row }) => {
                                const t = row.original;
                                return <div className="py-1 font-mono">{t.toolNo}</div>;
                            }
                        },
                        {
                            id: 'description', header: "Description", accessorFn: (t, index) => t?.description, cell: ({ row }) => {
                                const t = row.original;
                                return <div className="py-1">{t.description}</div>;
                            }
                        },
                        {
                            id: 'offset', header: "Offset", accessorFn: (t, index) => t?.offset, cell: ({ row }) => {
                                const t = row.original;
                                return <div className="py-1 font-mono">{t.offset ?? '—'}</div>;
                            }
                        },
                        {
                            id: 'speed', header: "Speed", accessorFn: (t, index) => t?.speed, cell: ({ row }) => {
                                const t = row.original;
                                return <div className="py-1">{t.speed ?? '—'}</div>;
                            }
                        },
                        {
                            id: 'feed', header: "Feed", accessorFn: (t, index) => t?.feed, cell: ({ row }) => {
                                const t = row.original;
                                return <div className="py-1">{t.feed ?? '—'}</div>;
                            }
                        }
                    ]} />
                  </div>
                )}
                {result.setupNotes.length > 0 && (
                  <div>
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Setup Notes</p>
                    <ul className="space-y-0.5 text-xs">{result.setupNotes.map((n, i) => <li key={i}>• {n}</li>)}</ul>
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <Button variant="outline" size="sm" onClick={() => generate.mutate()} disabled={generate.isPending || saveCode.isPending}>
                    <Sparkles className="mr-1 h-3.5 w-3.5" />Regenerate
                  </Button>
                  <Button variant="outline" size="sm" onClick={download}><Download className="mr-1 h-3.5 w-3.5" />Download</Button>
                  <Button size="sm" onClick={() => saveCode.mutate({ text: code, source: 'AI' })} disabled={saveCode.isPending || !ready || !code.trim()}>
                    <Save className="mr-1 h-3.5 w-3.5" />{saveCode.isPending ? 'Saving…' : 'Save as Draft Version'}
                  </Button>
                </div>
              </>
            )}
          </TabsContent>

          {/* ── Write / paste ── */}
          <TabsContent value="write" className="mt-3 space-y-3">
            <p className="text-xs text-muted-foreground">Type the program or paste it from your CAM / an existing file.</p>
            <textarea
              value={manualCode}
              onChange={e => setManualCode(e.target.value)}
              spellCheck={false}
              placeholder={'%\nO1234 (PART - OP10)\nG21 G90 G40 G80\n…\nM30\n%'}
              className="h-72 w-full rounded-md bg-gray-950 p-3 font-mono text-xs leading-relaxed text-green-300 placeholder:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary"
            />
            <div className="flex justify-end">
              <Button size="sm" onClick={() => saveCode.mutate({ text: manualCode, source: 'MANUAL' })} disabled={saveCode.isPending || !ready || !manualCode.trim()}>
                <Save className="mr-1 h-3.5 w-3.5" />{saveCode.isPending ? 'Saving…' : 'Save as Draft Version'}
              </Button>
            </div>
          </TabsContent>

          {/* ── Upload CAM file ── */}
          <TabsContent value="upload" className="mt-3 space-y-3">
            <FormField label="NC file from your CAM software" required hint=".nc .mpf .tap .h .ngc .cnc .eia .txt …">
              <Input type="file" accept={NC_ACCEPT} onChange={e => setFile(e.target.files?.[0] ?? null)} />
            </FormField>
            <FormField label="Version notes">
              <Textarea value={uploadNotes} onChange={e => setUploadNotes(e.target.value)} rows={2} placeholder="What changed / CAM project, post-processor…" />
            </FormField>
            <div className="flex justify-end">
              <Button size="sm" onClick={() => upload.mutate()} disabled={upload.isPending || !ready || !file}>
                <Upload className="mr-1 h-3.5 w-3.5" />{upload.isPending ? 'Uploading…' : 'Upload as Draft Version'}
              </Button>
            </div>
          </TabsContent>

          {/* ── Versions + prove-out ── */}
          <TabsContent value="versions" className="mt-3">
            {program
              ? <NcVersionList programId={program.id} versions={versions} />
              : <p className="py-4 text-center text-sm text-muted-foreground">
                  No program yet for this step — press <b>Start NC workflow</b> above.
                </p>}
          </TabsContent>
        </Tabs>
      </div>
    </Modal>
  )
}
