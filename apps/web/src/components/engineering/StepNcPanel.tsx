/**
 * The NC program of one machining step, inside the item's routing: its versions as chips, and the full workflow of
 * the chosen version (setup plan → code → simulation → prove-out & release, Download for NX, Edit as new version).
 * A step without a program starts one here (an empty draft: setup plan first).
 */
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileCode, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'
import { NcVersionWorkflow } from '@/pages/engineering/NcVersionDetail'
import type { NcVersion } from './NcVersionList'

const STATUS_TEXT: Record<string, string> = { DRAFT: 'Draft', PROVEN: 'Proven', RELEASED: 'Released', OBSOLETE: 'Old' }
const STATUS_TONE: Record<string, string> = {
  DRAFT: 'border-slate-300 text-slate-700', PROVEN: 'border-amber-300 text-amber-800',
  RELEASED: 'border-emerald-300 text-emerald-800', OBSOLETE: 'border-slate-200 text-slate-400',
}

export function StepNcPanel({ op, itemCode, only }: { op: { id: string; sequence: number; ncProgramRef?: string | null }; itemCode: string; /** Show only these workflow tabs (item workspace: one stage per step) */ only?: readonly string[] }) {
  const qc = useQueryClient()
  const canEdit = usePermissions().can('engineering.edit')
  const [programNo, setProgramNo] = useState(op.ncProgramRef || `${itemCode}-OP${op.sequence}`)
  const [selected, setSelected] = useState<string | null>(null)

  const { data: program, isLoading } = useQuery({
    queryKey: ['op-nc-program', op.id],
    queryFn: async () => {
      const list = await engineeringApi.getNCPrograms({ routingOperationId: op.id, pageSize: 5 })
      const first = (list?.items ?? [])[0]
      return first ? engineeringApi.getNCProgram(first.id) : null
    },
  })
  const versions: NcVersion[] = [...(program?.versions ?? [])].sort((a: NcVersion, b: NcVersion) => b.version - a.version)

  // Default: the open draft, else the released one, else the newest
  useEffect(() => {
    if (!versions.length) return
    if (selected && versions.some(v => v.id === selected)) return
    setSelected((versions.find(v => v.status === 'DRAFT') ?? versions.find(v => v.status === 'RELEASED') ?? versions[0]).id)
  }, [program?.id, versions.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const start = useMutation({
    mutationFn: () => engineeringApi.startNcWorkflow(op.id, { programNo: programNo.trim() }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['op-nc-program', op.id] })
      qc.invalidateQueries({ queryKey: ['nc-programs'] })
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      setSelected(r.versionId)
      toast({ title: `${programNo.trim()} v${r.version} started`, description: 'Make the setup plan first.' })
    },
    onError: (e: any) => toast({ title: 'Could not start the NC program', description: e?.response?.data?.message ?? e?.message, variant: 'destructive' }),
  })

  if (isLoading) return <MachineLoader label="Loading NC program…" className="min-h-[8rem]" />

  if (!program) {
    return (
      <div className="flex flex-col gap-3 rounded-lg border border-dashed p-4 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1 space-y-1 text-sm">
          <p className="flex items-center gap-1.5 font-semibold"><FileCode className="h-4 w-4" />No NC program for this step yet</p>
          <p className="text-xs text-muted-foreground">Start it here: setup plan → code (CAM file from NX, AI or editor) → simulation → prove-out → release.</p>
          <FormField label="Program No." className="max-w-xs pt-1">
            <Input value={programNo} onChange={e => setProgramNo(e.target.value)} className="font-mono" disabled={!canEdit} />
          </FormField>
        </div>
        <Button className="shrink-0" disabled={!canEdit || !programNo.trim() || start.isPending}
          title={canEdit ? undefined : 'Needs the engineering edit permission'} onClick={() => start.mutate()}>
          <Play className="mr-1.5 h-4 w-4" />{start.isPending ? 'Starting…' : 'Start NC program'}
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {versions.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Versions:</span>
          {versions.map(v => (
            <button key={v.id} type="button" onClick={() => setSelected(v.id)}
              className={cn('rounded-full border px-2.5 py-0.5 font-medium', STATUS_TONE[v.status],
                selected === v.id ? 'bg-primary text-primary-foreground border-primary' : 'bg-background hover:bg-muted')}>
              v{v.version} · {STATUS_TEXT[v.status] ?? v.status}
            </button>
          ))}
        </div>
      )}
      {selected && (
        <NcVersionWorkflow key={`${selected}-${only?.join() ?? ''}`} programId={program.id} versionId={selected} embedded only={only}
          onOpenVersion={(_p, vId) => { qc.invalidateQueries({ queryKey: ['op-nc-program', op.id] }); setSelected(vId) }} />
      )}
    </div>
  )
}
