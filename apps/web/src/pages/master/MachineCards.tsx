// Master → Machines as cards: one card per machine with its type, status, make and location (and hour rate / shop
// cost for cost roles). Search and status chips filter on the page; a card opens the machine.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Cpu, Edit, Eye, MapPin, MoreHorizontal, Search, Trash2 } from 'lucide-react'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { editUrl } from '@/components/shared/DetailPage'
import { useMachineTypes } from '@/hooks/useMachineTypes'
import { masterApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { cn, formatCurrency } from '@/lib/utils'
import type { Machine, MachineTypeRate } from '@/types'
import { usePermissions } from '@/hooks/usePermissions'

/** Coloured strip along the top of a card, by machine status */
const STRIP: Record<string, string> = {
  // Running green · idle or stopped red
  RUNNING: 'bg-emerald-500', IDLE: 'bg-red-400', BREAKDOWN: 'bg-red-600',
  MAINTENANCE: 'bg-red-500', OFFLINE: 'bg-red-300',
}
const STATUSES = ['ALL', 'RUNNING', 'IDLE', 'BREAKDOWN', 'MAINTENANCE', 'OFFLINE'] as const

export function MachineCards({ canDelete, onDelete }: { canDelete: boolean; onDelete: (m: Machine) => void }) {
  const navigate = useNavigate()
  const { label: typeLabel } = useMachineTypes()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('ALL')
  // Each machine's cost / hour (cost roles): from Machine Rates
  const seeCost = usePermissions().can('costing.view')
  const { data: rateTypes } = useQuery<MachineTypeRate[]>({ queryKey: ['machine-type-rates'], queryFn: () => masterApi.getMachineTypeRates(), enabled: seeCost })
  const costOf = new Map((rateTypes ?? []).flatMap((t) => t.machines.map((x) => [x.id, x] as const)))
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['machines', 'cards'],
    queryFn: () => masterApi.getMachines({ pageSize: 500 }),
  })
  const all: Machine[] = useMemo(() => data?.items ?? [], [data])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return all
      .filter((m) => status === 'ALL' || m.currentStatus === status)
      .filter((m) => !q || [m.code, m.name, typeLabel(m.machineType), m.manufacturer, m.model, m.location]
        .some((v) => v && String(v).toLowerCase().includes(q)))
      // Active first, then by code
      .sort((a, b) => Number(b.isActive !== false) - Number(a.isActive !== false) || a.code.localeCompare(b.code))
  }, [all, search, status, typeLabel])

  const count = (s: string) => (s === 'ALL' ? all.length : all.filter((m) => m.currentStatus === s).length)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search machines…" className="pl-8" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {STATUSES.filter((s) => s === 'ALL' || count(s) > 0).map((s) => (
            <button key={s} type="button" onClick={() => setStatus(s)}
              className={cn('rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                status === s ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted')}>
              {s === 'ALL' ? 'All' : s.charAt(0) + s.slice(1).toLowerCase()} · {count(s)}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-44 animate-pulse rounded-xl border bg-muted/40" />)}
        </div>
      ) : error ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-6 text-center text-sm">
          <p className="text-destructive">{apiMessage(error)}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : shown.length === 0 ? (
        <div className="rounded-lg border bg-card p-10 text-center">
          <Cpu className="mx-auto mb-3 h-10 w-10 text-muted-foreground/40" />
          <p className="font-medium">{all.length ? 'No machine matches' : 'No machines yet'}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {all.length ? 'Change the search or the status filter.' : 'Add your first machine with New Machine at the top.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((m) => {
            const inactive = m.isActive === false
            const make = [m.manufacturer, m.model].filter(Boolean).join(' ')
            return (
              <div key={m.id} role="link" tabIndex={0}
                onClick={() => navigate(`/master/machines/${m.id}`)}
                onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/master/machines/${m.id}`) }}
                className={cn('group flex cursor-pointer flex-col overflow-hidden rounded-xl border shadow-sm transition hover:border-primary/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                  // A running machine stands out in light blue
                  m.currentStatus === 'RUNNING' ? 'border-blue-300 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/40' : 'bg-card',
                  inactive && 'opacity-60')}>
                <div className={cn('h-1.5', STRIP[m.currentStatus] ?? 'bg-muted')} />
                <div className="flex flex-1 flex-col gap-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-semibold text-muted-foreground">{m.code}</p>
                      <p className="truncate text-base font-semibold" title={m.name}>{m.name}</p>
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="-mr-2 -mt-1 h-8 w-8 shrink-0" aria-label={`Actions for ${m.code}`} onClick={(e) => e.stopPropagation()}>
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                        <DropdownMenuItem onClick={() => navigate(`/master/machines/${m.id}`)}><Eye className="mr-2 h-4 w-4" />View</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => navigate(editUrl(`/master/machines/${m.id}`))}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
                        {canDelete && <DropdownMenuItem className="text-destructive" onClick={() => onDelete(m)}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{typeLabel(m.machineType)}</span>
                    <StatusBadge status={m.currentStatus} />
                    {inactive && <span className="rounded bg-muted px-1.5 py-0.5 text-2xs font-semibold uppercase text-muted-foreground">Inactive</span>}
                  </div>

                  <div className="space-y-1 text-sm text-muted-foreground">
                    {make && <p className="truncate" title={make}>{make}</p>}
                    {m.location && <p className="flex items-center gap-1 truncate"><MapPin className="h-3.5 w-3.5 shrink-0" />{m.location}</p>}
                  </div>

                  {/* Cost roles only: the API leaves hourlyRate out for others */}
                  {'hourlyRate' in m && (
                    <div className="mt-auto flex items-center justify-between border-t pt-2 text-xs">
                      <span className="text-muted-foreground">
                        {costOf.get(m.id)?.breakdown ? <>Cost <b className="text-foreground">{formatCurrency(costOf.get(m.id)!.breakdown!.computed)}</b> / hr</> : 'Cost / hr —'}
                        {m.hourlyRate != null && <> · charged {formatCurrency(Number(m.hourlyRate))}</>}
                        {costOf.get(m.id)?.setupRate != null && <> · setup {formatCurrency(costOf.get(m.id)!.setupRate!)}</>}
                      </span>
                      {m.carriesShopCost === false && <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">No shop cost</span>}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
