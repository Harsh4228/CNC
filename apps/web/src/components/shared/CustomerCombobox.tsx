import { useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronsUpDown, Search, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { masterApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { AddNewButton } from './AddNewButton'

interface CustomerComboboxProps {
  value?: string
  onChange: (customerId: string) => void
  placeholder?: string
  disabled?: boolean
  className?: string
  /** Show a small "+" beside the picker that opens the page adding a new customer (hidden without permission). Leave off for filters. */
  addNew?: boolean
}

export function CustomerCombobox({ value, onChange, placeholder = 'Select customer...', disabled, className, addNew }: CustomerComboboxProps) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')

  const { data: listData } = useQuery({
    queryKey: ['customers-combo', search],
    queryFn: () => masterApi.getCustomers({ search, pageSize: 30, isActive: true }),
    enabled: open,
    staleTime: 30_000,
  })

  const { data: selected } = useQuery({
    queryKey: ['customer', value],
    queryFn: () => masterApi.getCustomer(value!),
    enabled: !!value,
    staleTime: 5 * 60_000,
  })

  const customers: any[] = listData?.items ?? []
  const label = selected ? `${selected.name} (${selected.code})` : ''

  useEffect(() => {
    if (!open) setSearch('')
  }, [open])

  const handleSelect = (id: string) => {
    onChange(id)
    setOpen(false)
  }

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation()
    onChange('')
  }

  const picker = (
    <Popover open={open} onOpenChange={setOpen}>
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
            {value && (
              <X
                className="h-3.5 w-3.5 opacity-50 hover:opacity-100"
                onClick={handleClear}
              />
            )}
            <ChevronsUpDown className="h-4 w-4 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[340px] p-0" align="start">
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
          {customers.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No customers found</p>
          ) : (
            customers.map((c: any) => (
              <button
                key={c.id}
                type="button"
                onClick={() => handleSelect(c.id)}
                className={cn(
                  'flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-accent cursor-pointer text-left transition-colors',
                  value === c.id && 'bg-accent'
                )}
              >
                <Check className={cn('h-4 w-4 shrink-0 text-primary', value === c.id ? 'opacity-100' : 'opacity-0')} />
                <div className="min-w-0">
                  <p className="font-medium truncate">{c.name}</p>
                  <p className="text-xs text-muted-foreground">{c.code}{c.phone ? ` • ${c.phone}` : ''}</p>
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
      <AddNewButton entity="customer" />
    </div>
  )
}
