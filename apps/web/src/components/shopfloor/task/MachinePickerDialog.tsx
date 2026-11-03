import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Cpu } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/shared/Modal'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { masterApi } from '@/lib/api'
import { cn } from '@/lib/utils'

interface MachineRow { id: string; code: string; name: string; machineType: string; currentStatus?: string | null; isActive?: boolean }

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Only machines of this type (the routing step's); null = any machine */
  machineType: string | null
  /** Shown first (the operator's machines) */
  preferredIds?: string[]
  title?: string
  description?: string
  confirmLabel: string
  pending?: boolean
  onPick: (machineId: string) => void
}

const STATUS_TONE: Record<string, string> = {
  IDLE: 'text-emerald-700', RUNNING: 'text-blue-700', BREAKDOWN: 'text-red-700', MAINTENANCE: 'text-amber-700', OFFLINE: 'text-slate-500',
}

/** Which machine will you run it on? Big buttons, machines of the step's type only. */
export function MachinePickerDialog({ open, onOpenChange, machineType, preferredIds = [], title, description, confirmLabel, pending, onPick }: Props) {
  // Pre-select the machine that was chosen during tablet login
  const tabletMachineId = (() => { try { return sessionStorage.getItem('tablet-machine-id') ?? '' } catch { return '' } })()
  const [machineId, setMachineId] = useState('')
  useEffect(() => { if (open) setMachineId(tabletMachineId) }, [open])

  const { data, isLoading, isError } = useQuery({
    queryKey: ['machines-active'],
    queryFn: () => masterApi.getMachines({ isActive: true, pageSize: 100 }),
    enabled: open,
    staleTime: 60_000,
  })
  const machines = useMemo(() => {
    const raw = data as { items?: MachineRow[] } | MachineRow[] | undefined
    const all: MachineRow[] = Array.isArray(raw) ? raw : raw?.items ?? []
    const fit = all.filter((m) => m.isActive !== false && (!machineType || m.machineType === machineType))
    const pref = new Set(preferredIds)
    return fit.sort((a, b) => Number(pref.has(b.id)) - Number(pref.has(a.id)) || a.code.localeCompare(b.code))
  }, [data, machineType, preferredIds])
  const preferred = new Set(preferredIds)

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={title ?? 'Which machine?'}
      description={description ?? (machineType ? `Machines of type ${machineType.replace(/_/g, ' ')}` : undefined)}
      footer={<>
        <Button variant="outline" className="h-12 px-6" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
        <Button className="h-12 bg-emerald-600 px-6 text-base text-white hover:bg-emerald-700" disabled={!machineId || pending} onClick={() => onPick(machineId)}>
          {pending ? 'Please wait…' : confirmLabel}
        </Button>
      </>}
    >
      <div className="space-y-2">
        {isLoading && <MachineLoader label="Loading machines..." size="sm" />}
        {isError && <p className="py-4 text-center text-sm text-red-700">Could not load the machines — try again.</p>}
        {!isLoading && !isError && machines.length === 0 && (
          <p className="py-4 text-center text-sm text-muted-foreground">No active {machineType ? machineType.replace(/_/g, ' ') + ' ' : ''}machine found. Ask the planner.</p>
        )}
        {machines.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMachineId(m.id)}
            className={cn('flex min-h-[4rem] w-full items-center gap-3 rounded-lg border-2 p-3 text-left transition-colors',
              machineId === m.id ? 'border-primary bg-primary/5' : 'border-slate-200 hover:bg-accent')}
          >
            <Cpu className="h-6 w-6 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block font-mono text-lg font-bold">{m.code}</span>
              <span className="block truncate text-sm text-muted-foreground">{m.name}</span>
            </span>
            <span className="text-right text-xs">
              {preferred.has(m.id) && <span className="block font-semibold text-primary">My machine</span>}
              {m.currentStatus && <span className={cn('block font-medium', STATUS_TONE[m.currentStatus] ?? 'text-muted-foreground')}>{m.currentStatus}</span>}
            </span>
          </button>
        ))}
      </div>
    </Modal>
  )
}
