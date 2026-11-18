/**
 * Programmer verification workflow for one NC program version, the way shops work:
 *   (1) Setup plan — AI suggestion (clamping, work zero, features), checked and approved by the programmer
 *   (2) Code — from the CAM file, from the approved plan (AI, with a placeholder block per "Needs CAM" feature)
 *       or typed; CAM placeholders filled with code posted from NX / Mastercam…
 *   (3) Simulation — the programmer downloads the program, simulates it in their own software (NX, Vericut,
 *       Mastercam, Fusion 360…) and records PASS / FAIL with a screenshot
 *   (4) Prove-out: sent to the shop, the next work order runs it (dry run, single block); the first-off approval
 *       of that run (QC / setting approval) makes it PROVEN — then engineering releases it to the shop floor
 * The server enforces the order: a PASS needs its proof (report, checklist, machine, maybe a second person) and is
 * tied to the exact file; no prove-out while placeholders are open or the code changed after the simulation.
 * Versions without a setup plan (the older upload / editor flow) are still proven by hand.
 */
import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, Check, FlaskConical, Rocket, Sparkles, Send, Undo2,
  ClipboardList, Code2, MonitorPlay, Flag, Download, PenLine,
} from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { AiProgress } from '@/components/shared/AiProgress'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { SetupPlanPanel } from '@/components/engineering/SetupPlanPanel'
import { GcodeViewer } from '@/components/engineering/GcodeViewer'
import { CycleTimeCard } from '@/components/engineering/CycleTimeCard'
import { useNcFile } from '@/components/engineering/useNcFile'
import { NcCodeSource } from '@/components/engineering/NcCodeSource'
import { SetupSheetView } from '@/components/engineering/SetupSheetView'
import { ToolOffsetSheetView } from '@/components/engineering/ToolOffsetSheetView'
import { RevertButton } from '@/components/shared/EditMode'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, masterApi, runAiJob } from '@/lib/api'
import { errorMessage } from '@/lib/platformApi'
import { formatDateTime, getFileUrl, cn } from '@/lib/utils'
import { Checkbox } from '@/components/ui/checkbox'
import { MachineCombobox } from '@/components/shared/MachineCombobox'
import { SIM_CHECKS, type SimCheckKey } from '@/lib/ncVerification'
import { useAuth } from '@/hooks/useAuth'

// ─── Types ────────────────────────────────────────────────────────────────────

type NcVersionStatus = 'DRAFT' | 'PROVEN' | 'RELEASED' | 'OBSOLETE'

interface NcVersionDetail {
  id: string
  version: number
  status: NcVersionStatus
  filePath: string | null
  notes: string | null
  isCurrent: boolean
  provenAt?: string | null
  releasedAt?: string | null
  createdAt: string
  simulationStatus?: 'PASS' | 'FAIL' | null
  simulationTool?: string | null
  simulationNote?: string | null
  simulationScreenshotPath?: string | null
  simulationVerifiedAt?: string | null
  setupPlan?: unknown | null
  setupPlanApprovedAt?: string | null
  source?: string | null
  simulationChecklist?: Partial<Record<SimCheckKey, boolean>> | null
  simulationMachineId?: string | null
  codeUpdatedBy?: string | null
  createdBy?: string | null
  trialRequestedAt?: string | null
  provenByTaskId?: string | null
}

interface NcProgramDetail {
  id: string
  programNo: string
  description?: string | null
  machineType?: string | null
  controller?: string | null
  machine?: { id: string; name: string; code: string } | null
  routingOperationId?: string | null
  item?: { name?: string | null; code?: string | null } | null
  versions: NcVersionDetail[]
  /** Company setting: a simulation PASS must be signed by someone other than the code's author */
  secondPersonSignOff?: boolean
}

interface MachineOption { id: string; code: string; name: string; machineType: string | null; isActive?: boolean }

type SimTool = 'NX' | 'VERICUT' | 'MASTERCAM' | 'FUSION360' | 'OTHER'
type SimStatus = 'PASS' | 'FAIL'

const SIM_TOOLS: Array<{ value: SimTool; label: string }> = [
  { value: 'NX', label: 'Siemens NX' },
  { value: 'VERICUT', label: 'Vericut' },
  { value: 'MASTERCAM', label: 'Mastercam' },
  { value: 'FUSION360', label: 'Fusion 360' },
  { value: 'OTHER', label: 'Other' },
]

const STATUS_MAP: Record<NcVersionStatus, { label: string; variant: 'secondary' | 'warning' | 'success' | 'outline' }> = {
  DRAFT: { label: 'Draft', variant: 'secondary' },
  PROVEN: { label: 'Proven', variant: 'warning' },
  RELEASED: { label: 'Released', variant: 'success' },
  OBSOLETE: { label: 'Obsolete', variant: 'outline' },
}

const SOURCE_LABEL: Record<string, string> = { UPLOAD: 'CAM file', AI: 'AI', MANUAL: 'Editor' }

// ─── Step progress bar ────────────────────────────────────────────────────────

const STEPS = [
  { id: 1, label: 'Setup Plan', icon: ClipboardList },
  { id: 2, label: 'Code', icon: Code2 },
  { id: 3, label: 'Simulation', icon: MonitorPlay },
  { id: 4, label: 'Prove-out & Release', icon: Flag },
]

function ProgressBar({ activeStep }: { activeStep: number }) {
  return (
    <div className="mb-6 flex items-center gap-0">
      {STEPS.map((step, i) => {
        const done = step.id < activeStep
        const active = step.id === activeStep
        const Icon = step.icon
        return (
          <div key={step.id} className="flex flex-1 items-center">
            <div className="flex flex-col items-center gap-1 min-w-[60px]">
              <div className={cn(
                'flex h-8 w-8 items-center justify-center rounded-full border-2 text-sm font-semibold transition-colors',
                done && 'border-green-500 bg-green-500 text-white',
                active && 'border-primary bg-primary text-primary-foreground',
                !done && !active && 'border-muted-foreground/30 bg-muted text-muted-foreground',
              )}>
                {done ? <Check className="h-4 w-4" /> : <Icon className="h-3.5 w-3.5" />}
              </div>
              <span className={cn(
                'text-xs text-center leading-tight',
                active ? 'font-medium text-foreground' : 'text-muted-foreground',
              )}>{step.label}</span>
            </div>
            {i < STEPS.length - 1 && (
              <div className={cn(
                'flex-1 h-0.5 mb-5 mx-1 transition-colors',
                done ? 'bg-green-500' : 'bg-muted-foreground/20',
              )} />
            )}
          </div>
        )
      })}
    </div>
  )
}

// ─── Simulation form ──────────────────────────────────────────────────────────

function SimulationForm({ programId, versionId, openPlaceholders, authorIsMe, secondPerson }: {
  programId: string
  versionId: string
  openPlaceholders: string[]
  /** The signed-in person put this code in */
  authorIsMe: boolean
  /** Company setting: a PASS must be signed by someone other than the code's author */
  secondPerson: boolean
}) {
  const qc = useQueryClient()
  const [simStatus, setSimStatus] = useState<SimStatus>('PASS')
  const [simTool, setSimTool] = useState<SimTool>('NX')
  const [machineId, setMachineId] = useState('')
  const [checks, setChecks] = useState<Partial<Record<SimCheckKey, boolean>>>({})
  const [simNote, setSimNote] = useState('')
  const [evidence, setEvidence] = useState<File | null>(null)
  const isPass = simStatus === 'PASS'
  const allChecked = SIM_CHECKS.every(c => checks[c.key])
  // Same rules as the server (ncProgram.controller recordSimulation) — said here so nobody fills the form in vain
  const blocker = !isPass ? null
    : openPlaceholders.length ? `${openPlaceholders.length} CAM placeholder(s) are still in the program (${openPlaceholders.join(', ')}) — fill them in the G-code tab first.`
    : secondPerson && authorIsMe ? 'You put this code in — another programmer has to check the simulation and sign the PASS (company setting).'
    : !evidence ? 'Attach the simulation report or a screenshot — a PASS needs its proof.'
    : !machineId ? 'Choose the machine whose model you simulated on.'
    : !allChecked ? 'Confirm every check — tick only what you actually checked in the simulation.'
    : null

  const recordMutation = useMutation({
    mutationFn: () => {
      const fd = new FormData()
      fd.append('status', simStatus)
      fd.append('tool', simTool)
      if (machineId) fd.append('machineId', machineId)
      if (isPass) fd.append('checklist', JSON.stringify(checks))
      if (simNote) fd.append('note', simNote)
      // The upload middleware takes the file from the "file" field
      if (evidence) fd.append('file', evidence)
      return engineeringApi.recordSimulation(programId, versionId, fd)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['nc-version-detail'] })
      setEvidence(null)
      setSimNote('')
      setChecks({})
      toast({
        title: `Simulation recorded as ${simStatus}`,
        description: isPass ? 'Send the version for prove-out on the machine.' : 'Correct the program and simulate it again.',
      })
    },
    onError: (e: unknown) => toast({ title: 'Failed to record simulation', description: errorMessage(e), variant: 'destructive' }),
  })

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm">Record the simulation result</CardTitle>
        <p className="text-xs text-muted-foreground">
          The MES does not simulate — you do, in your own software. Download the program (G-code tab), simulate the posted code with the machine, fixture, clamps, holders and stock, then record what it showed with its report or screenshot.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="Simulation result" required>
            <div className="flex gap-3">
              {(['PASS', 'FAIL'] as SimStatus[]).map(s => (
                <label key={s} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="simStatus"
                    value={s}
                    checked={simStatus === s}
                    onChange={() => setSimStatus(s)}
                    className="accent-primary"
                  />
                  <span className={cn('text-sm font-medium', s === 'PASS' ? 'text-green-700' : 'text-red-700')}>{s}</span>
                </label>
              ))}
            </div>
          </FormField>

          <FormField label="Simulated in" required>
            <select
              value={simTool}
              onChange={e => setSimTool(e.target.value as SimTool)}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
            >
              {SIM_TOOLS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </FormField>

          <FormField label="Machine model used" required={isPass} hint="The machine whose kinematics and travels were simulated">
            <MachineCombobox value={machineId} onChange={setMachineId} placeholder="Select machine…" />
          </FormField>

          <FormField label="Simulation report / screenshot" required={isPass} hint="PDF report or PNG / JPG screenshot from the simulation">
            <Input
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              onChange={e => setEvidence(e.target.files?.[0] ?? null)}
            />
          </FormField>
        </div>

        {isPass && (
          <fieldset className="rounded-md border p-3 space-y-2">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">What you checked in the simulation</legend>
            {SIM_CHECKS.map(c => (
              <label key={c.key} className="flex items-start gap-2 text-sm cursor-pointer">
                <Checkbox
                  checked={!!checks[c.key]}
                  onCheckedChange={v => setChecks(prev => ({ ...prev, [c.key]: v === true }))}
                  className="mt-0.5"
                />
                <span>{c.label}</span>
              </label>
            ))}
          </fieldset>
        )}

        <FormField label="Note">
          <Textarea
            value={simNote}
            onChange={e => setSimNote(e.target.value.slice(0, 2000))}
            rows={2}
            placeholder={isPass ? 'Cycle time, near misses, optimisation notes…' : 'What failed: collision, gouge, overtravel, wrong zero…'}
          />
        </FormField>

        {blocker && (
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{blocker}</p>
        )}

        <div className="flex justify-end">
          <Button
            disabled={recordMutation.isPending || !!blocker}
            onClick={() => recordMutation.mutate()}
            className={cn(isPass ? '' : 'bg-red-600 hover:bg-red-700')}
          >
            {recordMutation.isPending ? 'Saving…' : `Record simulation ${simStatus}`}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────

/** The page (Engineering → NC Programs → a version): the same workflow with the page header */
export default function NcVersionDetail() {
  const { programId, versionId } = useParams<{ programId: string; versionId: string }>()
  return <NcVersionWorkflow programId={programId!} versionId={versionId!} />
}

/**
 * The whole NC workflow of one version — setup plan → code → simulation → prove-out & release, Download for NX,
 * Edit as new version. Shown on its own page, and embedded in the item's routing step (embedded: no page header;
 * onOpenVersion switches to another version in place instead of navigating).
 */
export function NcVersionWorkflow({ programId, versionId, embedded = false, onOpenVersion }: {
  programId: string
  versionId: string
  embedded?: boolean
  onOpenVersion?: (programId: string, versionId: string) => void
}) {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const [machineId, setMachineId] = useState('')
  const [setupElapsed, setSetupElapsed] = useState(0)
  const [tab, setTab] = useState('plan')
  const { user } = useAuth()

  // Program + version detail
  const { data: program, isLoading, isError, refetch } = useQuery<NcProgramDetail>({
    queryKey: ['nc-version-detail', versionId, programId],
    queryFn: () => engineeringApi.getNCProgram(programId!),
    enabled: !!programId,
  })

  const version = program?.versions.find(v => v.id === versionId)
  const { openPlaceholders, data: currentCode } = useNcFile(versionId!, version?.filePath ?? null)

  // Machines for the setup plan: this program's machine type first
  const { data: machines = [] } = useQuery({
    queryKey: ['machines-all'],
    queryFn: () => masterApi.getMachines({ page: 1, limit: 500 }),
    select: (d: unknown) => (Array.isArray(d) ? d : (d as { items?: MachineOption[] })?.items ?? []) as MachineOption[],
    staleTime: 5 * 60_000,
  })
  const machineType = (program?.machineType ?? '').toUpperCase()
  const sortedMachines = machines
    .filter(m => m.isActive !== false)
    .sort((a, b) => Number(b.machineType === machineType) - Number(a.machineType === machineType))

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['nc-version-detail', versionId, programId] })
    qc.invalidateQueries({ queryKey: ['nc-programs'] })
    qc.invalidateQueries({ queryKey: ['nc-program-detail'] })
    qc.invalidateQueries({ queryKey: ['op-nc-program'] })   // the version chips in the item's routing step
  }

  const err = (e: unknown) => toast({ title: 'Error', description: errorMessage(e), variant: 'destructive' })

  // Setup plan for THIS version (AI job) — a suggestion until the programmer approves it
  const generateSetupPlan = useMutation({
    mutationFn: () => {
      const routingOpId = program?.routingOperationId
      if (!routingOpId) throw new Error('No routing operation linked to this program.')
      setSetupElapsed(0)
      return runAiJob<unknown>(
        () => engineeringApi.generateSetupPlan(routingOpId, { machineId: machineId || null, ncVersionId: versionId }),
        setSetupElapsed,
      )
    },
    onSuccess: () => {
      refresh()
      toast({ title: 'Setup plan ready', description: 'Check it, correct what is wrong and approve it.' })
    },
    onError: (e: unknown) => toast({ title: 'Setup plan generation failed', description: errorMessage(e), variant: 'destructive' }),
  })

  // A proven / released version is never edited: its code and setup plan go into a new draft
  const newDraft = useMutation({
    mutationFn: () => engineeringApi.newDraftFromVersion(programId!, versionId!),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['nc-programs'] })
      toast({
        title: r.reused ? `v${r.version} is already an open draft` : `v${r.version} made — edit it here`,
        description: 'Change the setup plan or the code, then simulate and prove it again. The shop floor keeps the released version until you release this one.',
      })
      if (onOpenVersion) onOpenVersion(r.programId, r.versionId)
      else navigate(`/engineering/nc-programs/${r.programId}/versions/${r.versionId}`)
    },
    onError: (e: unknown) => toast({ title: 'Could not make a new version', description: errorMessage(e), variant: 'destructive' }),
  })

  const nxDownload = useMutation({
    mutationFn: () => engineeringApi.downloadNxPackage(programId!, versionId!),
    onSuccess: ({ blob, fileName }) => {
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = fileName
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      toast({ title: 'NX package downloaded', description: 'Unzip it, open part.stp in NX, then Tools > Journal > Play > create_setups.py. README.txt has the steps.' })
    },
    // An error comes back as a JSON blob
    onError: async (e: any) => {
      let message = errorMessage(e)
      try { const t = await e?.response?.data?.text?.(); if (t) message = JSON.parse(t).message ?? message } catch { /* keep the generic message */ }
      toast({ title: 'Could not make the NX package', description: message, variant: 'destructive' })
    },
  })

  const prove = useMutation({
    mutationFn: () => engineeringApi.proveNcVersion(programId!, versionId!),
    onSuccess: () => { refresh(); toast({ title: 'Marked as proven', description: 'Release it to hand it to the shop floor.' }) },
    onError: err,
  })

  const release = useMutation({
    mutationFn: () => engineeringApi.releaseNcVersion(programId!, versionId!),
    onSuccess: () => { refresh(); toast({ title: 'Released to the shop floor' }) },
    onError: err,
  })

  const sendProveOut = useMutation({
    mutationFn: () => engineeringApi.sendForProveOut(programId!, versionId!),
    onSuccess: () => { refresh(); toast({ title: 'Sent for prove-out', description: 'The next work order of this item runs this version. Its first-off approval proves it.' }) },
    onError: err,
  })

  const withdrawProveOut = useMutation({
    mutationFn: () => engineeringApi.withdrawProveOut(programId!, versionId!),
    onSuccess: () => { refresh(); toast({ title: 'Taken back from prove-out' }) },
    onError: err,
  })

  const revert = useMutation({
    mutationFn: (reason: string) => engineeringApi.revertNcRelease(programId!, versionId!, reason),
    onSuccess: () => { refresh(); toast({ title: 'Release reverted' }) },
    onError: err,
  })

  if (isLoading) {
    return <MachineLoader label="Loading version…" className={embedded ? 'min-h-[12rem]' : 'min-h-[calc(100dvh-10rem)]'} />
  }

  if (isError) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground space-y-2">
        <p>The version could not be loaded.</p>
        <Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button>
      </div>
    )
  }

  if (!program || !version) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground">
        Version not found.{' '}
        <button className="underline" onClick={() => navigate('/engineering/nc-programs')}>Go back</button>
      </div>
    )
  }

  const s = STATUS_MAP[version.status] ?? STATUS_MAP.DRAFT
  const isDraft = version.status === 'DRAFT'
  const hasPlan = !!version.setupPlan
  const planApproved = !!version.setupPlanApprovedAt
  const hasCode = !!version.filePath
  const simPassed = version.simulationStatus === 'PASS'

  // Same rules as the server (ncProgramVersions.proveNcVersion)
  // Same rules as the server (ncProgramVersions.machineBlocker)
  const proveBlocker = !hasCode ? 'Put the code in first'
    : openPlaceholders.length ? `Fill the ${openPlaceholders.length} CAM placeholder(s) first`
    : hasPlan && !planApproved ? 'Approve the setup plan first'
    : hasPlan && !simPassed ? 'Record a passed simulation first'
    : null
  const canProve = isDraft && !proveBlocker
  const canRelease = version.status === 'PROVEN'
  const waitingProveOut = isDraft && !!version.trialRequestedAt
  const authorIsMe = (version.codeUpdatedBy ?? version.createdBy) === user?.id
  const simMachine = sortedMachines.find(m => m.id === version.simulationMachineId)
  const checksDone = SIM_CHECKS.filter(c => version.simulationChecklist?.[c.key]).length

  const activeStep = version.status === 'RELEASED' || version.status === 'OBSOLETE' ? 5
    : version.status === 'PROVEN' ? 4
    : hasPlan && !planApproved ? 1
    : !hasCode && !hasPlan ? 1
    : !hasCode || openPlaceholders.length ? 2
    : !simPassed && hasPlan ? 3
    : 4

  const headerActions = (
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant={s.variant}>{s.label}</Badge>
            {version.source && <Badge variant="outline" className="text-xs">Code: {SOURCE_LABEL[version.source] ?? version.source}</Badge>}
            {version.simulationStatus === 'PASS' && (
              <Badge variant="success" className="text-xs">
                Sim PASS{version.simulationTool ? ` (${version.simulationTool})` : ''}
              </Badge>
            )}
            {version.simulationStatus === 'FAIL' && (
              <Badge variant="destructive" className="text-xs">Sim FAIL</Badge>
            )}
            {!isDraft && (
              <Button size="sm" disabled={newDraft.isPending} onClick={() => newDraft.mutate()}
                title="Copies this version's setup plan and code into a new draft to change — this version stays as it is">
                <PenLine className="mr-1.5 h-4 w-4" />{newDraft.isPending ? 'Making…' : 'Edit as new version'}
              </Button>
            )}
            {/* Everything the NX programmer needs, with a journal that builds the CAM setup in NX */}
            <Button variant="outline" size="sm" disabled={!version.setupPlan || nxDownload.isPending}
              title={version.setupPlan ? 'Part model, program, setup plan, tools and an NX journal that creates the setups — see README.txt in the zip' : 'Make the setup plan first (tab 1)'}
              onClick={() => nxDownload.mutate()}>
              <Download className="mr-1.5 h-4 w-4" />{nxDownload.isPending ? 'Preparing…' : 'Download for NX'}
            </Button>
          </div>
  )

  return (
    <div>
      {embedded ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">Program <span className="font-mono">{program.programNo}</span> · v{version.version}</p>
          {headerActions}
        </div>
      ) : (
      <PageHeader
        title={`NC Program v${version.version} — ${program.programNo}`}
        description={program.description ?? undefined}
        backHref="/engineering/nc-programs"
        breadcrumbs={[
          { label: 'Engineering' },
          { label: 'NC Programs', href: '/engineering/nc-programs' },
          { label: program.programNo },
          { label: `v${version.version}` },
        ]}
        actions={headerActions}
      />
      )}

      <ProgressBar activeStep={activeStep} />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4">
          <TabsTrigger value="plan"><ClipboardList className="mr-1 h-3.5 w-3.5" />Setup Plan</TabsTrigger>
          <TabsTrigger value="gcode"><Code2 className="mr-1 h-3.5 w-3.5" />G-code</TabsTrigger>
          <TabsTrigger value="simulation"><MonitorPlay className="mr-1 h-3.5 w-3.5" />Simulation</TabsTrigger>
          <TabsTrigger value="sheets"><Flag className="mr-1 h-3.5 w-3.5" />Sheets & Release</TabsTrigger>
        </TabsList>

        {/* ── Step 1: Setup Plan ── */}
        <TabsContent value="plan" className="space-y-4">
          {!hasPlan && !isDraft && (
            <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">This version was made without a setup plan.</p>
          )}
          {!hasPlan && isDraft && !generateSetupPlan.isPending && (
            <Card>
              <CardContent className="pt-6 space-y-4">
                <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground space-y-3">
                  <p>Generate a setup plan from the linked drawing, dimensions and routing: clamping, work offset and zero, and each feature marked as programmable here or needing CAM. It is a suggestion — you check and approve it. Without a plan you can still put the code in on the G-code tab.</p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <FormField label="Machine (optional)" hint="Defaults to any machine of the right type">
                      <select
                        value={machineId}
                        onChange={e => setMachineId(e.target.value)}
                        className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                      >
                        <option value="">Any {program.machineType ?? 'machine'}</option>
                        {sortedMachines.map(m => (
                          <option key={m.id} value={m.id}>{m.code} — {m.name}</option>
                        ))}
                      </select>
                    </FormField>
                  </div>
                  <Button
                    onClick={() => generateSetupPlan.mutate()}
                    className="bg-purple-600 text-white hover:bg-purple-700"
                  >
                    <Sparkles className="mr-1 h-4 w-4" />Generate Setup Plan
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {generateSetupPlan.isPending && (
            <AiProgress label="Generating setup plan…" elapsedSec={setupElapsed} />
          )}

          {hasPlan && (
            <SetupPlanPanel
              programId={programId!}
              versionId={versionId!}
              setupPlan={version.setupPlan}
              approved={planApproved}
              readOnly={!isDraft}
              onApproved={refresh}
            />
          )}
        </TabsContent>

        {/* ── Step 2: Code ── */}
        <TabsContent value="gcode" className="space-y-4">
          {isDraft && (
            <NcCodeSource
              programId={programId!}
              versionId={versionId!}
              routingOperationId={program.routingOperationId ?? null}
              programNo={program.programNo}
              controller={program.controller ?? null}
              hasCode={hasCode}
              hasPlan={hasPlan}
              planApproved={planApproved}
              currentCode={currentCode}
            />
          )}
          {hasCode && (
            <GcodeViewer
              programId={programId!}
              versionId={versionId!}
              filePath={version.filePath}
              programNo={program.programNo}
              controller={program.controller}
            />
          )}
          {/* Cycle time worked out from this code (cuts, rapids, tool changes) */}
          {hasCode && currentCode && <CycleTimeCard code={currentCode} machineType={program.machineType} />}
        </TabsContent>

        {/* ── Step 3: Simulation (in the programmer's own software) ── */}
        <TabsContent value="simulation" className="space-y-4">
          {version.simulationStatus && (
            <div className={cn(
              'rounded-md border px-3 py-2 text-sm flex items-start gap-3',
              simPassed ? 'border-green-300 bg-green-50 text-green-800' : 'border-red-300 bg-red-50 text-red-800',
            )}>
              {simPassed ? <Check className="h-4 w-4 shrink-0 mt-0.5" /> : <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />}
              <div className="space-y-0.5">
                <p className="font-medium">
                  Simulation {version.simulationStatus}
                  {version.simulationTool ? ` — ${SIM_TOOLS.find(t => t.value === version.simulationTool)?.label ?? version.simulationTool}` : ''}
                </p>
                {version.simulationVerifiedAt && <p className="text-xs opacity-80">Recorded {formatDateTime(version.simulationVerifiedAt)}</p>}
                {simPassed && (
                  <p className="text-xs">
                    {simMachine ? `Machine model: ${simMachine.code} — ${simMachine.name} · ` : ''}{checksDone} of {SIM_CHECKS.length} checks confirmed
                  </p>
                )}
                {version.simulationNote && <p className="text-xs">{version.simulationNote}</p>}
                {version.simulationScreenshotPath && (
                  <a href={getFileUrl(version.simulationScreenshotPath) ?? undefined} target="_blank" rel="noreferrer" className="text-xs underline">
                    Open screenshot / report
                  </a>
                )}
              </div>
            </div>
          )}

          {!hasCode ? (
            <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Put the code in first (G-code tab) — then simulate it.</p>
          ) : isDraft && (
            <SimulationForm
              programId={programId!}
              versionId={versionId!}
              openPlaceholders={openPlaceholders}
              authorIsMe={authorIsMe}
              secondPerson={!!program.secondPersonSignOff}
            />
          )}

          {isDraft && simPassed && !waitingProveOut && (
            <p className="rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800">
              Simulation passed — next, <strong>{hasPlan ? 'Send for prove-out' : 'Mark Proven'}</strong> on the Sheets & Release tab.
            </p>
          )}
        </TabsContent>

        {/* ── Step 4: Sheets, prove & release ── */}
        <TabsContent value="sheets" className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <CardTitle className="text-sm">Version Status</CardTitle>
                <div className="flex items-center gap-2">
                  <Badge variant={s.variant}>{s.label}</Badge>
                  {version.status === 'RELEASED' && (
                    <span className="text-xs text-muted-foreground">used on the shop floor</span>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground space-y-1">
              <p>Created {formatDateTime(version.createdAt)}</p>
              {version.provenAt && <p>Proven {formatDateTime(version.provenAt)}</p>}
              {version.releasedAt && <p>Released {formatDateTime(version.releasedAt)}</p>}
              {isDraft && proveBlocker && <p className="text-amber-700">{proveBlocker} — then it can go to the machine.</p>}
              {waitingProveOut && (
                <p className="text-blue-700">
                  Waiting for prove-out since {formatDateTime(version.trialRequestedAt!)}: the next work order of this item runs this version, and its first-off approval proves it.
                </p>
              )}
              {version.provenByTaskId && <p className="text-green-700">Proven by the first-off approval of its prove-out run.</p>}

              <div className="flex flex-wrap gap-2 pt-3">
                {isDraft && hasPlan && !waitingProveOut && (
                  <Button
                    size="sm"
                    disabled={sendProveOut.isPending || !canProve}
                    title={proveBlocker ?? undefined}
                    onClick={() => sendProveOut.mutate()}
                  >
                    <Send className="mr-1 h-3.5 w-3.5" />{sendProveOut.isPending ? 'Sending…' : 'Send for prove-out'}
                  </Button>
                )}
                {waitingProveOut && (
                  <Button variant="outline" size="sm" disabled={withdrawProveOut.isPending} onClick={() => withdrawProveOut.mutate()}>
                    <Undo2 className="mr-1 h-3.5 w-3.5" />{withdrawProveOut.isPending ? 'Taking back…' : 'Take back from prove-out'}
                  </Button>
                )}
                {isDraft && !hasPlan && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={prove.isPending || !canProve}
                    title={proveBlocker ?? undefined}
                    onClick={() => window.confirm(`Mark v${version.version} as proven? Do this after the first piece was made OK on the machine.`) && prove.mutate()}
                  >
                    <FlaskConical className="mr-1 h-3.5 w-3.5" />{prove.isPending ? 'Saving…' : 'Mark Proven'}
                  </Button>
                )}
                {canRelease && (
                  <Button
                    size="sm"
                    disabled={release.isPending}
                    onClick={() => window.confirm(`Release v${version.version}? Operators get this version from now on.`) && release.mutate()}
                  >
                    <Rocket className="mr-1 h-3.5 w-3.5" />{release.isPending ? 'Releasing…' : 'Release to Shop Floor'}
                  </Button>
                )}
                {version.status === 'RELEASED' && (
                  <RevertButton
                    what="NC release"
                    permission="engineering.revert"
                    isPending={revert.isPending}
                    consequence={`v${version.version} goes back to Proven and operators no longer get it.`}
                    onRevert={(reason) => revert.mutate(reason)}
                  />
                )}
              </div>
            </CardContent>
          </Card>

          <div>
            <h3 className="text-sm font-semibold mb-3">Setup Sheet</h3>
            <SetupSheetView programId={programId!} versionId={versionId!} />
          </div>

          <div>
            <h3 className="text-sm font-semibold mb-3">Tool Offset Sheet</h3>
            <ToolOffsetSheetView programId={programId!} versionId={versionId!} />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
