// "Runs on" of a routing machine step: any machine, any machine of one type, or one exact machine from
// Master → Machines. Picking a machine also sets its type (the server does the same on save).
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Cpu, Search, Shuffle } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { masterApi } from '@/lib/api'
import { cn } from '@/lib/utils'

interface MachineRow { id: string; code: string; name: string; machineType: string; toolMagazineCapacity?: number | null; isActive?: boolean }
export interface RunsOn { machineType: string | null; machineId: string | null; machine: { code: string; name: string; isActive: boolean } | null }

export function RunsOnDialog({ open, onOpenChange, value, types, onPick }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  value: { machineType: string | null; machineId: string | null }
  /** The company's machine types (Master → Machines → Machine types) */
  types: { code: string; name: string }[]
  onPick: (v: RunsOn) => void
}) {
  const [sel, setSel] = useState(value)
  const [q, setQ] = useState('')
  useEffect(() => { if (open) { setSel(value); setQ('') } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['machines-active'],
    queryFn: () => masterApi.getMachines({ isActive: true, pageSize: 100 }),
    enabled: open,
    staleTime: 60_000,
  })
  const machines = useMemo(() => {
    const raw = data as { items?: MachineRow[] } | MachineRow[] | undefined
    return (Array.isArray(raw) ? raw : raw?.items ?? []).filter(m => m.isActive !== false)
  }, [data])

  const needle = q.trim().toLowerCase()
  const groups = types
    .map(t => ({
      ...t,
      machines: machines.filter(m => m.machineType === t.code && (!needle || `${m.code} ${m.name}`.toLowerCase().includes(needle)))
        .sort((a, b) => a.code.localeCompare(b.code)),
    }))
    // Types with machines first; with a search, only types that match
    .filter(g => !needle || g.machines.length || g.name.toLowerCase().includes(needle))
    .sort((a, b) => Number(!a.machines.length) - Number(!b.machines.length))

  const pick = () => {
    const m = sel.machineId ? machines.find(x => x.id === sel.machineId) : undefined
    onPick({
      machineId: m ? m.id : null,
      machineType: m ? m.machineType : sel.machineType,
      machine: m ? { code: m.code, name: m.name, isActive: true } : null,
    })
    onOpenChange(false)
  }
  const isSel = (type: string | null, id: string | null) => sel.machineId === id && (id ? true : sel.machineType === type)

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Runs on"
      description="Any machine, any machine of a type, or one exact machine. Work orders of an exact machine go straight to its queue."
      footer={<>
        <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button onClick={pick}>Select</Button>
      </>}
    >
      <div className="space-y-3">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input autoFocus className="pl-8" placeholder="Search machine code or name" value={q} onChange={e => setQ(e.target.value)} aria-label="Search machines" />
        </div>
        <Option selected={isSel(null, null)} onClick={() => setSel({ machineType: null, machineId: null })}
          icon={<Shuffle className="h-4 w-4" />} title="Any machine" sub="Every machine's tablet shows the job" />
        {isLoading && <p className="py-4 text-center text-sm text-muted-foreground">Loading machines…</p>}
        {isError && (
          <p className="py-2 text-center text-sm text-destructive">Could not load the machines. <button type="button" className="underline" onClick={() => refetch()}>Try again</button></p>
        )}
        {!isLoading && !isError && groups.length === 0 && (
          <p className="py-4 text-center text-sm text-muted-foreground">No machine matches. Add machines in Master → Machines.</p>
        )}
        {!isLoading && !isError && groups.map(g => (
          <section key={g.code} className="space-y-1.5">
            <p className="pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.name}</p>
            <Option selected={isSel(g.code, null)} onClick={() => setSel({ machineType: g.code, machineId: null })}
              icon={<Shuffle className="h-4 w-4" />} title={`Any ${g.name}`}
              sub={g.machines.length ? `The first free of ${g.machines.length} machine${g.machines.length === 1 ? '' : 's'} takes it` : 'No active machine of this type yet'} />
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {g.machines.map(m => (
                <Option key={m.id} selected={isSel(null, m.id)} onClick={() => setSel({ machineType: m.machineType, machineId: m.id })}
                  icon={<Cpu className="h-4 w-4" />} title={<span className="font-mono">{m.code}</span>}
                  sub={[m.name, m.toolMagazineCapacity ? `${m.toolMagazineCapacity} pockets` : ''].filter(Boolean).join(' · ')} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </Modal>
  )
}

function Option({ selected, onClick, icon, title, sub }: { selected: boolean; onClick: () => void; icon: React.ReactNode; title: React.ReactNode; sub: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={selected}
      className={cn('relative flex w-full min-w-0 items-center gap-3 rounded-lg border p-2.5 text-left text-sm transition',
        selected ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/60')}>
      <span className="text-muted-foreground">{icon}</span>
      <span className="min-w-0 flex-1 pr-5">
        <span className="block font-semibold">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{sub}</span>
      </span>
      {selected && <Check className="absolute right-2 top-2 h-4 w-4 text-primary" />}
    </button>
  )
}
