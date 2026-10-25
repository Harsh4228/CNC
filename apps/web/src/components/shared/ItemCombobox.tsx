import { useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronsUpDown, Search, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { masterApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { AddNewButton } from './AddNewButton'

interface ItemComboboxProps {
  value?: string
  /** Second argument is the picked item row (code, name, customerId, ...); undefined when cleared. */
  onChange: (itemId: string, item?: any) => void
  placeholder?: string
  disabled?: boolean
  className?: string
  /** Show a small "+" beside the picker that opens the page adding a new item (hidden without permission). Leave off for filters. */
  addNew?: boolean
}

export function ItemCombobox({ value, onChange, placeholder = 'Select item...', disabled, className, addNew }: ItemComboboxProps) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')

  const { data: listData } = useQuery({
    queryKey: ['items-combo', search],
    queryFn: () => masterApi.getItems({ search, pageSize: 30, isActive: true }),
    enabled: open,
    staleTime: 30_000,
  })

  const { data: selected } = useQuery({
    queryKey: ['item', value],
    queryFn: () => masterApi.getItem(value!),
    enabled: !!value,
    staleTime: 5 * 60_000,
  })

  const itemList: any[] = listData?.items ?? []
  const label = selected ? `${selected.name} (${selected.code})` : ''

  useEffect(() => {
    if (!open) setSearch('')
  }, [open])

  const handleSelect = (id: string) => {
    onChange(id, itemList.find(i => i.id === id))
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
            placeholder="Search by name or part code..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-7 border-none shadow-none focus-visible:ring-0 p-0"
            autoFocus
          />
        </div>
        <div className="max-h-64 overflow-y-auto py-1">
          {itemList.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No items found</p>
          ) : (
            itemList.map((item: any) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelect(item.id)}
                className={cn(
                  'flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-accent cursor-pointer text-left transition-colors',
                  value === item.id && 'bg-accent'
                )}
              >
                <Check className={cn('h-4 w-4 shrink-0 text-primary', value === item.id ? 'opacity-100' : 'opacity-0')} />
                <div className="min-w-0">
                  <p className="font-medium truncate">{item.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {item.code}{item.drawingNo ? ` • Dwg: ${item.drawingNo}` : ''}{item.materialSpec ? ` • ${item.materialSpec}` : ''}
                  </p>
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
      <AddNewButton entity="item" />
    </div>
  )
}
