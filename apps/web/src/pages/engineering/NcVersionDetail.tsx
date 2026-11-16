/**
 * Programmer verification workflow for one NC program version.
 * Steps: (1) Setup Plan → (2) G-code Review → (3) Simulation Sign-off → (4) Release
 */
import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, Check, FlaskConical, Rocket, Sparkles,
  ClipboardList, Code2, MonitorPlay, Flag,
} from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { AiProgress } from '@/components/shared/AiProgress'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { SetupPlanPanel } from '@/components/engineering/SetupPlanPanel'
import { GcodeViewer } from '@/components/engineering/GcodeViewer'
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
import { formatDateTime, cn } from '@/lib/utils'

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
  simulationVerifiedAt?: string | null
  setupPlan?: unknown | null
  source?: string | null
  routingOperationId?: string | null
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
}

type SimTool = 'NX' | 'VERICUT' | 'MASTERCAM' | 'FUSION360' | 'OTHER'
type SimStatus = 'PASS' | 'FAIL'

const STATUS_MAP: Record<NcVersionStatus, { label: string; variant: 'secondary' | 'warning' | 'success' | 'outline' }> = {
  DRAFT: { label: 'Draft', variant: 'secondary' },
  PROVEN: { label: 'Proven', variant: 'warning' },
  RELEASED: { label: 'Released', variant: 'success' },
  OBSOLETE: { label: 'Obsolete', variant: 'outline' },
}

// ─── Step progress bar ────────────────────────────────────────────────────────

const STEPS = [
  { id: 1, label: 'Setup Plan', icon: ClipboardList },
  { id: 2, label: 'G-code Review', icon: Code2 },
  { id: 3, label: 'Simulation', icon: MonitorPlay },
  { id: 4, label: 'Release', icon: Flag },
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

function SimulationForm({ programId, versionId }: { programId: string; versionId: string }) {
  const qc = useQueryClient()
  const [simStatus, setSimStatus] = useState<SimStatus>('PASS')
  const [simTool, setSimTool] = useState<SimTool>('NX')
  const [simNote, setSimNote] = useState('')
  const [screenshot, setScreenshot] = useState<File | null>(null)

  const recordMutation = useMutation({
    mutationFn: () => {
      const fd = new FormData()
      fd.append('status', simStatus)
      fd.append('tool', simTool)
      if (simNote) fd.append('note', simNote)
      if (screenshot) fd.append('screenshot', screenshot)
      return engineeringApi.recordSimulation(programId, versionId, fd)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['nc-version-detail'] })
      toast({ title: `Simulation recorded as ${simStatus}`, description: simStatus === 'PASS' ? 'You can now mark this version as proven.' : 'Fix the issues and re-run simulation.' })
    },
    onError: (e: any) => toast({ title: 'Failed to record simulation', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm">Record Simulation Result</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="Simulation Result" required>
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

          <FormField label="Simulation Tool" required>
            <select
              value={simTool}
              onChange={e => setSimTool(e.target.value as SimTool)}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
            >
              {(['NX', 'VERICUT', 'MASTERCAM', 'FUSION360', 'OTHER'] as SimTool[]).map(t => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </FormField>

          <FormField label="Note" className="sm:col-span-2">
            <Textarea
              value={simNote}
              onChange={e => setSimNote(e.target.value)}
              rows={2}
              placeholder="Any collision warnings, optimisation notes…"
            />
          </FormField>

          <FormField label="Screenshot (optional)" hint="PNG or JPG of the simulation result">
            <Input
              type="file"
              accept="image/png,image/jpeg,image/jpg"
              onChange={e => setScreenshot(e.target.files?.[0] ?? null)}
            />
          </FormField>
        </div>

        <div className="flex justify-end">
          <Button
            disabled={recordMutation.isPending}
            onClick={() => recordMutation.mutate()}
            className={cn(simStatus === 'PASS' ? '' : 'bg-red-600 hover:bg-red-700')}
          >
            {recordMutation.isPending ? 'Saving…' : `Record Simulation ${simStatus}`}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function NcVersionDetail() {
  const { programId, versionId } = useParams<{ programId: string; versionId: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()

  const [machineId, setMachineId] = useState('')
  const [setupElapsed, setSetupElapsed] = useState(0)
  const [tab, setTab] = useState('plan')

  // Program + version detail
  const { data: program, isLoading } = useQuery<NcProgramDetail>({
    queryKey: ['nc-version-detail', versionId, programId],
    queryFn: async () => {
      const p = await engineeringApi.getNCProgram(programId!)
      return p
    },
    enabled: !!programId,
  })

  const version = program?.versions.find(v => v.id === versionId)

  // Machines for setup plan generation
  const { data: machines = [] } = useQuery({
    queryKey: ['machines-all'],
    queryFn: () => masterApi.getMachines({ page: 1, limit: 500 }),
    select: (d: any) => (Array.isArray(d) ? d : d?.items ?? []) as any[],
    staleTime: 5 * 60_000,
  })

  // Sorted by this program's machine type first
  const sortedMachines = [...machines].filter(m => m.isActive !== false).sort((a: any, b: any) =>
    Number(b.machineType === (program?.machineType ?? '').toUpperCase()) - Number(a.machineType === (program?.machineType ?? '').toUpperCase()),
  )

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['nc-version-detail', versionId, programId] })
    qc.invalidateQueries({ queryKey: ['nc-programs'] })
    qc.invalidateQueries({ queryKey: ['nc-program-detail'] })
  }

  const err = (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' })

  // Generate setup plan (AI job)
  const generateSetupPlan = useMutation({
    mutationFn: () => {
      const routingOpId = version?.routingOperationId ?? program?.routingOperationId
      if (!routingOpId) throw new Error('No routing operation linked to this version.')
      setSetupElapsed(0)
      return runAiJob<unknown>(
        () => engineeringApi.generateSetupPlan(routingOpId, { machineId: machineId || null }),
        setSetupElapsed,
      )
    },
    onSuccess: () => {
      refresh()
      toast({ title: 'Setup plan ready', description: 'Review the plan and approve it to continue.' })
    },
    onError: (e: any) => toast({ title: 'Setup plan generation failed', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  // Prove and release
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

  const revert = useMutation({
    mutationFn: (reason: string) => engineeringApi.revertNcRelease(programId!, versionId!, reason),
    onSuccess: () => { refresh(); toast({ title: 'Release reverted' }) },
    onError: err,
  })

  // Determine active workflow step
  const activeStep = (() => {
    if (!version?.setupPlan) return 1
    // Count open placeholders — simple proxy: if file exists and plan is approved, go to step 2
    if (version.status === 'RELEASED') return 4
    if (version.simulationStatus === 'PASS') return 4
    if (version.setupPlan) return 3
    return 2
  })()

  if (isLoading) {
    return <MachineLoader label="Loading version…" className="min-h-[calc(100dvh-10rem)]" />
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

  const canProve = version.status === 'DRAFT' && version.simulationStatus === 'PASS'
  const canRelease = version.status === 'PROVEN'

  return (
    <div>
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
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant={s.variant}>{s.label}</Badge>
            {version.simulationStatus === 'PASS' && (
              <Badge variant="success" className="text-xs">
                Sim PASS{version.simulationTool ? ` (${version.simulationTool})` : ''}
              </Badge>
            )}
            {version.simulationStatus === 'FAIL' && (
              <Badge variant="destructive" className="text-xs">Sim FAIL</Badge>
            )}
          </div>
        }
      />

      {/* 4-step progress bar */}
      <ProgressBar activeStep={activeStep} />

      {/* Main tabs */}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4">
          <TabsTrigger value="plan"><ClipboardList className="mr-1 h-3.5 w-3.5" />Setup Plan</TabsTrigger>
          <TabsTrigger value="gcode"><Code2 className="mr-1 h-3.5 w-3.5" />G-code</TabsTrigger>
          <TabsTrigger value="simulation"><MonitorPlay className="mr-1 h-3.5 w-3.5" />Simulation</TabsTrigger>
          <TabsTrigger value="sheets"><Flag className="mr-1 h-3.5 w-3.5" />Sheets & Release</TabsTrigger>
        </TabsList>

        {/* ── Step 1: Setup Plan ── */}
        <TabsContent value="plan" className="space-y-4">
          {!version.setupPlan && !generateSetupPlan.isPending && (
            <Card>
              <CardContent className="pt-6 space-y-4">
                <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground space-y-3">
                  <p>Generate a structured setup plan from the linked drawing, dimensions, and routing. The AI produces clamping, work offset, and feature-by-feature breakdown.</p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <FormField label="Machine (optional)" hint="Defaults to any machine of the right type">
                      <select
                        value={machineId}
                        onChange={e => setMachineId(e.target.value)}
                        className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                      >
                        <option value="">Any {program.machineType ?? 'machine'}</option>
                        {sortedMachines.map((m: any) => (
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

          {!!version.setupPlan && (
            <SetupPlanPanel
              programId={programId!}
              versionId={versionId!}
              setupPlan={version.setupPlan}
              approved={true}
              onApproved={refresh}
            />
          )}
        </TabsContent>

        {/* ── Step 2: G-code Review ── */}
        <TabsContent value="gcode" className="space-y-4">
          {!version.setupPlan && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Complete the setup plan first (Step 1) before reviewing the G-code.
            </div>
          )}
          <GcodeViewer
            programId={programId!}
            versionId={versionId!}
            filePath={version.filePath}
            programNo={program.programNo}
            controller={program.controller}
          />
        </TabsContent>

        {/* ── Step 3: Simulation Sign-off ── */}
        <TabsContent value="simulation" className="space-y-4">
          {/* Current status */}
          {version.simulationStatus && (
            <div className={cn(
              'rounded-md border px-3 py-2 text-sm flex items-center gap-3',
              version.simulationStatus === 'PASS'
                ? 'border-green-300 bg-green-50 text-green-800'
                : 'border-red-300 bg-red-50 text-red-800',
            )}>
              {version.simulationStatus === 'PASS'
                ? <Check className="h-4 w-4 shrink-0" />
                : <AlertTriangle className="h-4 w-4 shrink-0" />}
              <div>
                <p className="font-medium">
                  Simulation {version.simulationStatus}
                  {version.simulationTool ? ` — ${version.simulationTool}` : ''}
                </p>
                {version.simulationVerifiedAt && (
                  <p className="text-xs opacity-80">Recorded {formatDateTime(version.simulationVerifiedAt)}</p>
                )}
              </div>
            </div>
          )}

          {/* Re-record or first time */}
          <SimulationForm programId={programId!} versionId={versionId!} />

          {canProve && (
            <div className="rounded-md border border-green-200 bg-green-50 p-3 text-sm flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Check className="h-4 w-4 text-green-600" />
                <p className="text-green-800">Simulation passed — ready to mark as proven after first piece is OK on the machine.</p>
              </div>
              <Button
                size="sm"
                disabled={prove.isPending}
                onClick={() => window.confirm(`Mark v${version.version} as proven? Do this after the first piece was made OK on the machine.`) && prove.mutate()}
              >
                <FlaskConical className="mr-1 h-3.5 w-3.5" />{prove.isPending ? 'Saving…' : 'Mark Proven'}
              </Button>
            </div>
          )}
        </TabsContent>

        {/* ── Step 4: Sheets & Release ── */}
        <TabsContent value="sheets" className="space-y-4">
          {/* Status card */}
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

              <div className="flex flex-wrap gap-2 pt-3">
                {version.status === 'DRAFT' && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={prove.isPending || !canProve}
                    title={!canProve ? 'Simulation must pass before proving' : undefined}
                    onClick={() => window.confirm(`Mark v${version.version} as proven?`) && prove.mutate()}
                  >
                    <FlaskConical className="mr-1 h-3.5 w-3.5" />{prove.isPending ? 'Saving…' : 'Mark Proven'}
                  </Button>
                )}
                {version.status === 'PROVEN' && canRelease && (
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

          {/* Setup sheet */}
          <div>
            <h3 className="text-sm font-semibold mb-3">Setup Sheet</h3>
            <SetupSheetView programId={programId!} versionId={versionId!} />
          </div>

          {/* Tool offset sheet */}
          <div>
            <h3 className="text-sm font-semibold mb-3">Tool Offset Sheet</h3>
            <ToolOffsetSheetView programId={programId!} versionId={versionId!} />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
