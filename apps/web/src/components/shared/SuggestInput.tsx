// A text box with the software's own suggestion list (not the browser's): click → search the suggestions, pick one,
// or keep what was typed ("Use …"). The value is free text — the list only helps (e.g. Instruments & Gauges for a
// dimension's instrument).
import { useMemo, useState } from 'react'
import { Check, ChevronsUpDown, Plus, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export function SuggestInput({ value, onChange, suggestions, placeholder = 'Pick or type', className, disabled, emptyText = 'Nothing in the list', addNewLabel }: {
  value: string | null | undefined; onChange: (v: string) => void; suggestions: string[]
  placeholder?: string; className?: string; disabled?: boolean; emptyText?: string
  /** Shows "+ <label>" at the top of the list: type a new name in its own box and add it */
  addNewLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [q, setQ] = useState('')
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shown = useMemo(() => suggestions.filter((s) => words.every((w) => s.toLowerCase().includes(w))).slice(0, 100),
    [suggestions, q]) // eslint-disable-line react-hooks/exhaustive-deps
  const typed = q.trim()
  const pick = (v: string) => { onChange(v); setOpen(false); setQ('') }

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) { setQ(''); setAdding(false); setNewName('') } }}>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled}
          className={cn('flex h-7 w-full min-w-0 items-center justify-between gap-1 rounded-md border border-input bg-background px-1.5 text-left text-xs disabled:opacity-60', className)}>
          <span className={cn('min-w-0 truncate', !value && 'text-muted-foreground/60')}>{value || placeholder}</span>
          <span className="flex shrink-0 items-center gap-0.5">
            {value && !disabled && <X className="h-3 w-3 opacity-50 hover:opacity-100" onClick={(e) => { e.stopPropagation(); onChange('') }} />}
            <ChevronsUpDown className="h-3.5 w-3.5 opacity-50" />
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search or type a new one…"
            className="h-7 border-none p-0 shadow-none focus-visible:ring-0"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (shown[0] && words.length) pick(shown[0]); else if (typed) pick(typed) } }} />
        </div>
        {addNewLabel && (adding ? (
          <div className="flex items-center gap-2 border-b bg-primary/5 px-3 py-2">
            <Input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New name" className="h-8 text-sm"
              onKeyDown={(e) => { if (e.key === 'Enter' && newName.trim()) { e.preventDefault(); pick(newName.trim()) } }} />
            <Button type="button" size="sm" className="h-8" disabled={!newName.trim()} onClick={() => pick(newName.trim())}>Add</Button>
          </div>
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="flex w-full items-center gap-2 border-b px-3 py-2 text-left text-sm font-medium text-primary hover:bg-accent">
            <Plus className="h-4 w-4" />{addNewLabel}
          </button>
        ))}
        <div className="max-h-64 overflow-y-auto py-1">
          {typed && !suggestions.some((s) => s.toLowerCase() === typed.toLowerCase()) && (
            <button type="button" onClick={() => pick(typed)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-primary hover:bg-accent">
              <span className="font-medium">Use “{typed}”</span><span className="text-xs text-muted-foreground">typed by hand</span>
            </button>
          )}
          {!shown.length && !typed && <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>}
          {shown.map((s) => (
            <button key={s} type="button" onClick={() => pick(s)}
              className={cn('flex w-full items-center gap-2 border-l-4 px-3 py-1.5 text-left text-sm hover:bg-accent', value === s ? 'border-l-primary bg-primary/10 text-primary' : 'border-l-transparent')}>
              <Check className={cn('h-3.5 w-3.5 shrink-0', value === s ? 'opacity-100' : 'opacity-0')} />
              <span className="min-w-0 truncate">{s}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
