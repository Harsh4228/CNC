import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronsUpDown, Search, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { productionApi } from '@/lib/api'
import { cn } from '@/lib/utils'

type JcOption = {
  id: string
  jcNo: string
  status: string
  plannedQty: string
  itemName: string | null
  itemCode: string | null
  operationName: string | null
}

interface JobCardComboboxProps {
  value?: string
  onChange: (id: string, jc?: JcOption) => void
  placeholder?: string
  disabled?: boolean
  className?: string
  filterStatus?: string[]
}

export function JobCardCombobox({
  value,
  onChange,
  placeholder = 'Select job card...',
  disabled,
  className,
  filterStatus,
}: JobCardComboboxProps) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')

  const { data } = useQuery({
    queryKey: ['jc-combo', search, filterStatus],
    queryFn: () =>
      productionApi.getJobCards({ search: search || undefined, pageSize: 30 }),
    enabled: open,
    staleTime: 15_000,
    select: (d: any) => {
      let items: JcOption[] = d?.items ?? []
      if (filterStatus?.length) {
        items = items.filter((j) => filterStatus.includes(j.status))
      }
      return items
    },
  })

  const list: JcOption[] = data ?? []

  // Separate query to get the selected JC label when dropdown is closed
  const { data: selectedJc } = useQuery({
    queryKey: ['jc-single', value],
    queryFn: () => productionApi.getJobCard(value!),
    enabled: !!value && !open,
    staleTime: 60_000,
    select: (d: any) => d as JcOption,
  })

  const selectedFromList = list.find((j) => j.id === value)
  const jcData = selectedFromList ?? selectedJc

  const label = jcData
    ? `${jcData.jcNo}${jcData.itemName ? ` — ${jcData.itemName}` : ''}`
    : value
    ? `JC ${value.slice(0, 8)}…`
    : ''

  const handleSelect = (jc: JcOption) => {
    onChange(jc.id, jc)
    setOpen(false)
    setSearch('')
  }

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation()
    onChange('')
  }

  const STATUS_COLOR: Record<string, string> = {
    PENDING: 'text-slate-400',
    IN_PROGRESS: 'text-blue-600',
    ON_HOLD: 'text-orange-500',
    COMPLETED: 'text-green-600',
    CANCELLED: 'text-red-500',
  }

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSearch('') }}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          disabled={disabled}
          className={cn('w-full justify-between font-normal h-9 px-3 border-input bg-card hover:border-muted-foreground/60 hover:bg-card data-[state=open]:border-primary', !label && 'text-muted-foreground', className)}
        >
          <span className="truncate font-mono text-sm">{label || placeholder}</span>
          <span className="ml-2 flex shrink-0 items-center gap-1">
            {value && !disabled && (
              <X className="h-3.5 w-3.5 opacity-50 hover:opacity-100" onClick={handleClear} />
            )}
            <ChevronsUpDown className="h-4 w-4 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[420px] p-0" align="start">
        <div className="flex items-center border-b px-3 py-2 gap-2">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <Input
            placeholder="Search by job card no..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-7 border-none shadow-none focus-visible:ring-0 p-0 font-mono"
            autoFocus
          />
        </div>
        <div className="max-h-64 overflow-y-auto py-1">
          {list.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No job cards found</p>
          ) : (
            list.map((jc) => (
              <button
                key={jc.id}
                type="button"
                onClick={() => handleSelect(jc)}
                className={cn(
                  'flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-accent cursor-pointer text-left transition-colors',
                  value === jc.id && 'bg-accent',
                )}
              >
                <Check className={cn('h-4 w-4 shrink-0 text-primary', value === jc.id ? 'opacity-100' : 'opacity-0')} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-medium">{jc.jcNo}</span>
                    <span className={`text-xs font-medium ${STATUS_COLOR[jc.status] ?? ''}`}>{jc.status}</span>
                  </div>
                  {(jc.itemName || jc.operationName) && (
                    <p className="text-xs text-muted-foreground truncate">
                      {jc.itemName && <span>{jc.itemName}</span>}
                      {jc.itemName && jc.operationName && <span> · </span>}
                      {jc.operationName && <span>{jc.operationName}</span>}
                      {jc.plannedQty && <span> · Qty: {Number(jc.plannedQty).toFixed(0)}</span>}
                    </p>
                  )}
                </div>
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
