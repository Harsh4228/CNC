/**
 * The operation list as a navigator: program order (move, switch off, remove), by tool, or by feature, with the number
 * of tool changes. Switching an operation off keeps it in the list but leaves it out of the program.
 */
import { useState } from 'react'
import { ArrowDown, ArrowUp, Box, CircleDot, Circle, Cylinder, Drill, Eye, EyeOff, Hash, Layers, Pencil, Ruler, Scan, Square, Trash2, Type } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { CamManualOperation } from '@/lib/api'
import { fewestToolChanges, isOff, NAV_VIEWS, navigate, toolChanges, type NavItem, type NavView } from '@/lib/camNavigator'
import { transformSummary } from '@/lib/camHandMore'
import { kindName, operationSummary, operationTarget } from '@/lib/camWorkspace'

const ICONS: Record<string, typeof Drill> = {
  FACE: Layers, MILL: Square, SPOT: CircleDot, DRILL: Drill, TAP: Hash, REAM: Circle, BORE: Scan, CSINK: Cylinder, CHAMFER: Ruler,
  THREAD_MILL: Hash, DEEP_DRILL: Drill, REST: Square, ENGRAVE: Type, BACK_BORE: Scan, GUN_DRILL: Drill,
  T_SLOT: Square, DOVETAIL: Square, WRAP_TEXT: Type, WRAP_PATH: Cylinder,
}

interface Props {
  ops: CamManualOperation[]
  nameOf: (id: string) => string
  onChange: (next: CamManualOperation[]) => void
  /** Open the editor for the operation at this place in the list */
  onEdit?: (index: number) => void
}

export function OperationNavigator({ ops, nameOf, onChange, onEdit }: Props) {
  const [view, setView] = useState<NavView>('order')
  const groups = navigate(ops, view, nameOf)
  const now = toolChanges(ops), fewest = fewestToolChanges(ops)
  const move = (i: number, by: number) => { const next = [...ops]; next.splice(i + by, 0, ...next.splice(i, 1)); onChange(next) }
  const toggle = (i: number) => onChange(ops.map((o, j) => (j === i ? { ...o, suppressed: o.suppressed ? undefined : true } : o)))
  const off = ops.filter(isOff).length

  const card = ({ index: i, op: o }: NavItem) => {
    const Icon = ICONS[o.kind] ?? Box
    const dim = isOff(o)
    return (
      <li key={i} className={`rounded-md border bg-background p-2 text-sm ${dim ? 'opacity-60' : ''}`}>
        <div className="flex items-start gap-2">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted"><Icon className="h-4 w-4" aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <p className={`truncate font-medium ${dim ? 'line-through' : ''}`}>{i + 1}. {kindName(o.kind)}{dim && <span className="ml-1 text-xs font-normal no-underline">(off)</span>}</p>
            <p className="text-xs text-muted-foreground">T{o.toolNo}{operationSummary(o) ? ` · ${operationSummary(o)}` : ''}</p>
            {view !== 'feature' && <p className="line-clamp-2 text-xs text-muted-foreground">{operationTarget(o, nameOf)}</p>}
            {transformSummary(o) && <p className="text-xs text-muted-foreground">{transformSummary(o)}</p>}
          </div>
        </div>
        <div className="mt-1 flex justify-end">
          {onEdit && <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Change operation ${i + 1}`} title="Change the tool, the values or the holes and pockets of this operation" onClick={() => onEdit(i)}><Pencil className="h-4 w-4" /></Button>}
          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={dim ? `Switch operation ${i + 1} on` : `Switch operation ${i + 1} off`} aria-pressed={!dim} title={dim ? 'Off: left out of the program. Press to switch on.' : 'On. Press to leave it out of the program but keep it here.'} onClick={() => toggle(i)}>
            {dim ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </Button>
          {view === 'order' && (
            <>
              <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Move down" disabled={i === ops.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Remove operation" onClick={() => onChange(ops.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
            </>
          )}
        </div>
      </li>
    )
  }

  return (
    <div className="space-y-2">
      <div role="tablist" aria-label="Operation view" className="flex gap-1 rounded-md bg-muted p-1">
        {NAV_VIEWS.map(v => (
          <button key={v.key} type="button" role="tab" aria-selected={view === v.key} title={v.help} onClick={() => setView(v.key)}
            className={`min-h-9 flex-1 rounded px-2 text-xs font-medium ${view === v.key ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>{v.label}</button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {now} tool change{now === 1 ? '' : 's'}{fewest < now ? `, ${fewest} if each tool's work were done together` : ''}{off ? ` · ${off} switched off` : ''}
      </p>
      {groups.map(g => (
        <div key={g.key}>
          {view !== 'order' && <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.title} <span className="font-normal normal-case">({g.items.length})</span></p>}
          <ol className="space-y-2">{g.items.map(card)}</ol>
        </div>
      ))}
    </div>
  )
}
