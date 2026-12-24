import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronsUpDown, Search, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { engineeringApi } from '@/lib/api'
import type { Drawing } from '@/types'
import { cn } from '@/lib/utils'

interface DrawingComboboxProps {
  value?: string
  /** Second argument is the picked drawing (drawing no, current revision, ...); undefined when cleared. */
  onChange: (drawingId: string, drawing?: Drawing) => void
  selectedName?: string
  placeholder?: string
  disabled?: boolean
  className?: string
  /** Only drawings not yet assigned to an item (the item page picks from these) */
  unassignedOnly?: boolean
}

export function DrawingCombobox({ value, onChange, selectedName, placeholder = 'Select drawing...', disabled, className, unassignedOnly }: DrawingComboboxProps) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')

  const { data: listData } = useQuery({
    queryKey: ['drawings-combo', search, unassignedOnly],
    queryFn: () => engineeringApi.getDrawings({ search, pageSize: 50, unassigned: unassignedOnly || undefined }),
    enabled: open,
    staleTime: 30_000,
  })

  const drawingList: Drawing[] = listData?.items ?? []

  const selectedFromList = drawingList.find(m => m.id === value)
  const label = selectedFromList
    ? `${selectedFromList.drawingNo}${selectedFromList.currentRevision ? ` Rev ${selectedFromList.currentRevision}` : ""}`
    : selectedName || (value ? `Drawing ${value.slice(0, 8)}…` : '')

  const handleSelect = (id: string) => {
    onChange(id, drawingList.find(m => m.id === id))
    setOpen(false)
  }

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation()
    onChange('')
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
            placeholder="Search by drawing no, title or item..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-7 border-none shadow-none focus-visible:ring-0 p-0"
            autoFocus
          />
        </div>
        <div className="max-h-64 overflow-y-auto py-1">
          {drawingList.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No drawings found</p>
          ) : (
            drawingList.map((m) => (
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
                  <p className="font-medium truncate">{m.drawingNo}{m.currentRevision ? ` — Rev ${m.currentRevision}` : ""}</p>
                  <p className="text-xs text-muted-foreground truncate">{m.title || "Untitled"}{m.item ? ` • ${m.item.code}` : " • unassigned"}</p>
                </div>
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
