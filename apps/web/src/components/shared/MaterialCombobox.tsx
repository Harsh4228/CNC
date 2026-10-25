import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronsUpDown, Search, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { masterApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { AddNewButton } from './AddNewButton'

interface MaterialComboboxProps {
  value?: string
  /** Second argument is the picked material row (unit, unitCost, ...); undefined when cleared. */
  onChange: (materialId: string, material?: any) => void
  selectedName?: string
  placeholder?: string
  disabled?: boolean
  className?: string
  /** Show a small "+" beside the picker that opens the page adding a new material (hidden without permission). Leave off for filters. */
  addNew?: boolean
  /** Only the shop's own materials (OWN) or only customers' (CUSTOMER) */
  ownerType?: 'OWN' | 'CUSTOMER'
}

export function MaterialCombobox({ value, onChange, selectedName, placeholder = 'Select material...', disabled, className, addNew, ownerType }: MaterialComboboxProps) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')

  const { data: listData } = useQuery({
    queryKey: ['materials-combo', search, ownerType ?? 'ALL'],
    queryFn: () => masterApi.getMaterials({ search, pageSize: 50, isActive: true, ownerType }),
    enabled: open,
    staleTime: 30_000,
  })

  const materialList: any[] = listData?.items ?? []

  const selectedFromList = materialList.find(m => m.id === value)
  const label = selectedFromList
    ? `${selectedFromList.name} (${selectedFromList.code})`
    : selectedName || (value ? `Material ${value.slice(0, 8)}…` : '')

  const handleSelect = (id: string) => {
    onChange(id, materialList.find(m => m.id === id))
    setOpen(false)
  }

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation()
    onChange('')
  }

  const picker = (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSearch('') }}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          disabled={disabled}
          className={cn('w-full justify-between font-normal h-9 px-3', !label && 'text-muted-foreground', className)}
        >
          <span className="truncate">{label || placeholder}</span>
          <span className="ml-2 flex shrink-0 items-center gap-1">
            {value && !disabled && (
              <X className="h-3.5 w-3.5 opacity-50 hover:opacity-100" onClick={handleClear} />
            )}
            <ChevronsUpDown className="h-4 w-4 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[380px] p-0" align="start">
        <div className="flex items-center border-b px-3 py-2 gap-2">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <Input
            placeholder="Search by name or code..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-7 border-none shadow-none focus-visible:ring-0 p-0"
            autoFocus
          />
        </div>
        <div className="max-h-64 overflow-y-auto py-1">
          {materialList.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No materials found</p>
          ) : (
            materialList.map((m: any) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleSelect(m.id)}
                className={cn(
                  'flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-accent cursor-pointer text-left transition-colors',
                  value === m.id && 'bg-accent'
                )}
              >
                <Check className={cn('h-4 w-4 shrink-0 text-primary', value === m.id ? 'opacity-100' : 'opacity-0')} />
                <div className="min-w-0">
                  <p className="font-medium truncate">{m.name}</p>
                  <p className="text-xs text-muted-foreground">{m.code} • {m.materialType} • {m.unit}</p>
                </div>
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )

  if (!addNew || disabled) return picker
  return (
    <div className="flex items-center gap-1.5">
      <div className="min-w-0 flex-1">{picker}</div>
      <AddNewButton entity="material" />
    </div>
  )
}
