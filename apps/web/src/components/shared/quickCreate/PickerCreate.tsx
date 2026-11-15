// The "Add new …" part of a picker's dropdown: what the person typed after "/new" (or a search that found nothing)
// becomes the new record's name. Used by every searchable picker of a kind listed in entities.ts.
import { CornerDownLeft, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { parseNewCommand, searchPlaceholderWithNew } from './newCommand'
import { useQuickCreate } from './QuickCreate'
import type { QuickEntityKey, QuickRecord } from './entities'

/**
 * Wires a picker's search box to quick create.
 * - `isCommand`: the search starts with /new — hide the normal list and offer only "Add".
 * - `onKeyDown`: put on the search input; Enter on "/new …" opens the popup.
 * - `start()`: opens the popup with the typed name; `onCreated` gets the new record (the picker chooses it).
 */
export function usePickerCreate(entity: QuickEntityKey | null | undefined, search: string, onCreated: (r: QuickRecord) => void, closePicker: () => void) {
  const qc = useQuickCreate(entity)
  const { isCommand, name } = parseNewCommand(search)
  const start = async (typed = name) => {
    closePicker()
    const record = await qc.create(typed)
    if (record) onCreated(record)
  }
  return {
    enabled: qc.canCreate,
    label: qc.label,
    isCommand: qc.canCreate && isCommand,
    name,
    start,
    placeholder: (base: string) => (qc.canCreate ? searchPlaceholderWithNew(base) : base),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && qc.canCreate && isCommand) { e.preventDefault(); e.stopPropagation(); void start() }
    },
  }
}

/** Rows at the bottom of the dropdown (or the only row while typing /new). */
export function PickerCreateRows({ pc, noMatches }: { pc: ReturnType<typeof usePickerCreate>; noMatches: boolean }) {
  if (!pc.enabled) return null
  const typed = pc.name.trim()
  const text = pc.isCommand
    ? (typed ? <>Add new {pc.label} “<b>{typed}</b>”</> : <>Add new {pc.label}</>)
    : noMatches && typed ? <>Add “<b>{typed}</b>” as new {pc.label}</> : <>Add new {pc.label}</>
  return (
    <div className={cn(!pc.isCommand && 'border-t')}>
      <button
        type="button"
        onClick={() => void pc.start(pc.isCommand || noMatches ? typed : '')}
        className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-primary hover:bg-accent', pc.isCommand && 'bg-accent font-medium')}
      >
        <Plus className="h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{text}</span>
        {pc.isCommand && <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground"><CornerDownLeft className="h-3 w-3" />Enter</span>}
      </button>
    </div>
  )
}
