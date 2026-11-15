import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'
import { ADD_TARGETS, type AddEntity } from './addNewTargets'
import { QUICK_ENTITIES, type QuickEntityKey, type QuickRecord } from './quickCreate/entities'
import { useQuickCreate } from './quickCreate/QuickCreate'
import { QuickAddButton } from './RemoteCombobox'

const quickKey = (entity: AddEntity): QuickEntityKey | null => (entity in QUICK_ENTITIES ? entity as QuickEntityKey : null)

/**
 * Opens the add page in a NEW TAB, so what the person has already typed in the form they are on (a receipt with ten lines,
 * a sales order) is not lost. Set to false to go to the add page in the same tab instead.
 */
const OPEN_IN_NEW_TAB = true

/** May the signed-in user add this kind of record? (Without it the "+" is not shown.) */
export const useCanAdd = (entity: AddEntity) => usePermissions().canEdit(ADD_TARGETS[entity].module)

/**
 * The small "+" beside a picker: opens the page that adds a vendor / item / customer / machine…
 * Sizes: default h-9 (shared comboboxes), 'tall' h-10 (planning pickers), 'compact' h-8 (inside the routing table).
 * Hidden when the user may not add. When the person comes back to this tab, the lists of that kind of record are reloaded,
 * so the record they just added is in the picker.
 */
export function AddNewButton({ entity, tall, compact, className, onCreated }: {
  entity: AddEntity; tall?: boolean; compact?: boolean; className?: string
  /** Told about the record added in the popup (choose it in the field) */
  onCreated?: (r: QuickRecord) => void
}) {
  const quick = useQuickCreate(quickKey(entity))
  // Kinds with a quick form open the popup on this screen; the others (a sales order) open their page in a new tab
  if (quick.canCreate) {
    return <QuickAddButton label={quick.label} className={className} size={compact ? 'compact' : tall ? 'tall' : 'default'}
      onClick={async () => { const r = await quick.create(); if (r) onCreated?.(r) }} />
  }
  return <AddPageLink entity={entity} tall={tall} compact={compact} className={className} />
}

function AddPageLink({ entity, tall, compact, className }: { entity: AddEntity; tall?: boolean; compact?: boolean; className?: string }) {
  const canAdd = useCanAdd(entity)
  const qc = useQueryClient()
  const waiting = useRef(false)

  useEffect(() => {
    if (!OPEN_IN_NEW_TAB) return
    const reload = () => {
      if (!waiting.current) return
      waiting.current = false
      const stem = ADD_TARGETS[entity].queryStem
      void qc.invalidateQueries({ predicate: (q) => q.queryKey.some((k) => typeof k === 'string' && k.toLowerCase().includes(stem)) })
    }
    const onVisible = () => { if (document.visibilityState === 'visible') reload() }
    window.addEventListener('focus', reload)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', reload)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [entity, qc])

  if (!canAdd) return null
  const t = ADD_TARGETS[entity]
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button asChild variant="outline" size="icon" className={cn('shrink-0', compact ? 'h-8 w-8' : tall ? 'h-10 w-10' : 'h-9 w-9', className)}>
            <Link
              to={t.to}
              aria-label={`Add new ${t.label}`}
              {...(OPEN_IN_NEW_TAB ? { target: '_blank', rel: 'noopener' } : {})}
              onClick={() => { waiting.current = true }}
            >
              <Plus className="h-4 w-4" />
            </Link>
          </Button>
        </TooltipTrigger>
        <TooltipContent>Add new {t.label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/**
 * Puts the "+" beside a field that is not one of the shared pickers. Renders the field alone when the user may not add.
 * Prefer a picker with "Add new" built in (CustomerCombobox… addNew, SearchPicker createEntity): it also understands /new.
 */
export function WithAdd({ entity, tall, compact, children, onCreated }: {
  entity: AddEntity; tall?: boolean; compact?: boolean; children: React.ReactNode; onCreated?: (r: QuickRecord) => void
}) {
  const canAdd = useCanAdd(entity)
  if (!canAdd) return <>{children}</>
  return (
    <div className="flex items-center gap-1.5">
      <div className="min-w-0 flex-1">{children}</div>
      <AddNewButton entity={entity} tall={tall} compact={compact} onCreated={onCreated} />
    </div>
  )
}
