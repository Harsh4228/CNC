/**
 * Page-level View / Edit mode (item page). Opening a page shows everything read-only; "Edit" (after a
 * confirm) unlocks every section, "Done" locks it again. Components that sit outside a provider (other pages)
 * behave as before: editable.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Eye, Pencil, Undo2, AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from '@/components/shared/Modal'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { FormField } from '@/components/shared/FormField'
import { useAuth } from '@/hooks/useAuth'
import { EditModeContext, useEditMode, type EditModeValue } from './editModeContext'

// State + style constants live in editModeContext.ts (re-exported here for existing imports)
export { useEditMode, EDITABLE, CHANGED, EDIT_ACTION } from './editModeContext'

export function EditModeProvider({ children, label = 'this item' }: { children: ReactNode; label?: string }) {
  const [editing, setEditing] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [dirty, setDirtyMap] = useState<Record<string, boolean>>({})
  const anyDirty = Object.values(dirty).some(Boolean)

  // Unsaved changes: warn before closing / reloading the tab
  useEffect(() => {
    if (!anyDirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [anyDirty])

  const value: EditModeValue = {
    editing,
    requestEdit: () => setConfirmOpen(true),
    stopEdit: () => {
      if (anyDirty && !window.confirm('You have unsaved changes. Leave edit mode and discard them?')) return
      setDirtyMap({})
      setEditing(false)
    },
    setDirty: (section, d) => setDirtyMap(prev => (prev[section] === d ? prev : { ...prev, [section]: d })),
  }

  return (
    <EditModeContext.Provider value={value}>
      {children}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Switch to edit mode?"
        description={`You can now change ${label}: details, drawings, dimensions, BOM, routing and NC programs. Editable fields are highlighted in indigo. Click "Done" when you are finished.`}
        confirmLabel="Start editing"
        variant="default"
        onConfirm={() => { setEditing(true); setConfirmOpen(false) }}
      />
    </EditModeContext.Provider>
  )
}

/** The Edit / Done button for the page header. */
export function EditModeToggle() {
  const { editing, requestEdit, stopEdit } = useEditMode()
  return editing
    ? <Button onClick={stopEdit} className="bg-indigo-600 text-white hover:bg-indigo-700"><Eye className="mr-2 h-4 w-4" />Done editing</Button>
    : <Button variant="outline" onClick={requestEdit}><Pencil className="mr-2 h-4 w-4" />Edit</Button>
}

/** Banner while in edit mode, so it is always clear that changes are possible. */
export function EditModeBanner() {
  const { editing } = useEditMode()
  if (!editing) return null
  return (
    <div className="flex items-center gap-2 rounded-md border border-indigo-300 bg-indigo-50 px-4 py-2 text-sm text-indigo-900">
      <Pencil className="h-4 w-4" />
      <span><b>Edit mode</b> — highlighted fields and the buttons in each tab can change the item. Click <b>Done editing</b> when finished.</span>
    </div>
  )
}

/** Admin-only "Revert" with a required reason (kept in the audit log). Hidden for everyone else. */
export function RevertButton({ what, consequence, onRevert, isPending, size = 'sm' }: {
  /** e.g. 'routing approval' */
  what: string
  /** What happens after reverting, shown in the warning */
  consequence: string
  onRevert: (reason: string) => void
  isPending?: boolean
  size?: 'sm' | 'default'
}) {
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  if (user?.role !== 'ADMIN') return null
  return (
    <>
      <Button size={size} variant="outline" className="border-red-300 text-red-700 hover:bg-red-50"
        onClick={() => { setReason(''); setOpen(true) }}>
        <Undo2 className="mr-1 h-3.5 w-3.5" />Revert
      </Button>
      <Modal open={open} onOpenChange={setOpen} title={`Revert ${what}?`} size="sm"
        footer={<>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="destructive" disabled={reason.trim().length < 3 || isPending}
            onClick={() => { onRevert(reason.trim()); setOpen(false) }}>
            {isPending ? 'Reverting…' : `Revert ${what}`}
          </Button>
        </>}>
        <div className="space-y-3">
          <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{consequence} Only an Admin can do this; it is recorded in the audit log.</span>
          </div>
          <FormField label="Reason" required>
            <Textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} placeholder="Why is this being reverted?" />
          </FormField>
        </div>
      </Modal>
    </>
  )
}
