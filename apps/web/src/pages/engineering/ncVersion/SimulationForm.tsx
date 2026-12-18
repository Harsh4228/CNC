// NC version workflow: types, step progress bar and the simulation sign-off form.
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, ClipboardList, Code2, MonitorPlay, Flag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { errorMessage } from '@/lib/platformApi'
import { cn } from '@/lib/utils'
import { Checkbox } from '@/components/ui/checkbox'
import { MachineCombobox } from '@/components/shared/MachineCombobox'
import { SIM_CHECKS, type SimCheckKey } from '@/lib/ncVerification'

// ─── Types ────────────────────────────────────────────────────────────────────

type NcVersionStatus = 'DRAFT' | 'PROVEN' | 'RELEASED' | 'OBSOLETE'

export interface NcVersionDetail {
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

export interface NcProgramDetail {
  id: string
  programNo: string
  description?: string | null
  machineType?: string | null
  controller?: string | null
  machine?: { id: string; name: string; code: string } | null
  routingOperationId?: string | null
  itemId?: string | null
  item?: { name?: string | null; code?: string | null } | null
  versions: NcVersionDetail[]
  /** Company setting: a simulation PASS must be signed by someone other than the code's author */
  secondPersonSignOff?: boolean
}

export interface MachineOption { id: string; code: string; name: string; machineType: string | null; isActive?: boolean }

type SimTool = 'NX' | 'VERICUT' | 'MASTERCAM' | 'FUSION360' | 'OTHER'
type SimStatus = 'PASS' | 'FAIL'

export const SIM_TOOLS: Array<{ value: SimTool; label: string }> = [
  { value: 'NX', label: 'Siemens NX' },
  { value: 'VERICUT', label: 'Vericut' },
  { value: 'MASTERCAM', label: 'Mastercam' },
  { value: 'FUSION360', label: 'Fusion 360' },
  { value: 'OTHER', label: 'Other' },
]

export const STATUS_MAP: Record<NcVersionStatus, { label: string; variant: 'secondary' | 'warning' | 'success' | 'outline' }> = {
  DRAFT: { label: 'Draft', variant: 'secondary' },
  PROVEN: { label: 'Proven', variant: 'warning' },
  RELEASED: { label: 'Released', variant: 'success' },
  OBSOLETE: { label: 'Obsolete', variant: 'outline' },
}

export const SOURCE_LABEL: Record<string, string> = { UPLOAD: 'CAM file', AI: 'AI', MANUAL: 'Editor' }

// ─── Step progress bar ────────────────────────────────────────────────────────

const STEPS = [
  { id: 1, label: 'Setup plan', icon: ClipboardList },
  { id: 2, label: 'Code', icon: Code2 },
  { id: 3, label: 'Simulation', icon: MonitorPlay },
  { id: 4, label: 'Prove-out & release', icon: Flag },
]

export function ProgressBar({ activeStep }: { activeStep: number }) {
  return (
    <div className="mb-4 flex items-center gap-0 overflow-x-auto pb-1" role="list" aria-label="Where this version stands">
      {STEPS.map((step, i) => {
        const done = step.id < activeStep
        const active = step.id === activeStep
        const Icon = step.icon
        return (
          <div key={step.id} role="listitem" className="flex flex-1 items-center">
            <div className="flex min-w-[3.5rem] max-w-[7rem] flex-col items-center gap-1">
              <div className={cn(
                'flex h-8 w-8 items-center justify-center rounded-full border-2 text-sm font-semibold transition-colors',
                done && 'border-green-500 bg-green-500 text-white',
                active && 'border-primary bg-primary text-primary-foreground',
                !done && !active && 'border-muted-foreground/30 bg-muted text-muted-foreground',
              )}>
                {done ? <Check className="h-4 w-4" /> : <Icon className="h-3.5 w-3.5" />}
              </div>
              <span className={cn(
                'text-2xs text-center leading-tight sm:text-xs',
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

export function SimulationForm({ programId, versionId, openPlaceholders, authorIsMe, secondPerson }: {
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
