/**
 * Page-level View / Edit mode (item page). The page opens read-only; "Edit" unlocks every section at once
 * (no confirm) and turns into "View". Sections keep their changes as drafts and register save / discard with
 * the page: the one "Save" next to View saves them all. View, leaving the page or closing the tab with unsaved
 * changes asks Save / Don't save / Cancel. Components outside a provider (other pages) are editable and save
 * themselves, as before.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useBlocker } from 'react-router-dom'
import { Eye, Pencil, Undo2, AlertTriangle, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { EditModeContext, useEditMode, type EditModeValue, type SectionHandle } from './editModeContext'
import { errorText } from '@/lib/errors'
import { useIsActiveTab, tabNavigation } from './tabsCore'

// State + style constants live in editModeContext.ts (re-exported here for existing imports)
export { useEditMode, useEditSection, EDITABLE, CHANGED, EDIT_ACTION } from './editModeContext'

const SECTION_LABEL: Record<string, string> = { details: 'Details', dimensions: 'Dimensions', bom: 'BOM', routing: 'Routing' }
const label = (s: string) => SECTION_LABEL[s] ?? s
const errMsg = (e: unknown) => errorText(e)

interface Pending { what: string; proceed: () => void; cancel?: () => void }

export function EditModeProvider({ children, initialEditing = false }: { children: ReactNode; initialEditing?: boolean }) {
  const [editing, setEditing] = useState(initialEditing)
  const [dirty, setDirtyMap] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [autoState, setAutoState] = useState<EditModeValue['autoState']>('idle')
  const busy = useRef(false)
  const handles = useRef(new Map<string, SectionHandle>())
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  const dirtySections = Object.keys(dirty).filter(s => dirty[s])
  const anyDirty = dirtySections.length > 0

  // Closing / reloading the browser tab with unsaved changes: the browser's own warning
  useEffect(() => {
    if (!anyDirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [anyDirty])

  // Another page of the app with unsaved changes: ask first (switching tabs on this page keeps the drafts)
  // Switching app tabs keeps this page (and its drafts) alive, so it never asks; a page in a hidden tab never blocks
  const activeTab = useIsActiveTab()
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    activeTab && !tabNavigation.on && anyDirty && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (blocker.state === 'blocked') setPending({ what: 'leave this page', proceed: () => blocker.proceed(), cancel: () => blocker.reset() })
  }, [blocker.state]) // eslint-disable-line react-hooks/exhaustive-deps

  const saveAll = async () => {
    const sections = Object.keys(dirtyRef.current).filter(s => dirtyRef.current[s])
    if (!sections.length) return true
    busy.current = true
    setSaving(true)
    let ok = true
    try {
      for (const s of sections) {
        const h = handles.current.get(s)
        if (!h) continue
        try { await h.save() } catch (e) {
          ok = false
          toast({ title: `Could not save ${label(s)}`, description: errMsg(e), variant: 'destructive' })
        }
      }
    } finally { setSaving(false); busy.current = false }
    if (ok) { setAutoState('idle') }
    if (ok) toast({ title: sections.length > 1 ? `Saved (${sections.map(label).join(', ')})` : `${label(sections[0])} saved` })
    return ok
  }

  // Automatic save: when the person finishes a piece of work — opens another tab or step, or leaves the window —
  // every changed section saves by itself, so a forgotten Save or a reload never loses work. It never runs on a
  // timer while someone is still typing (that saved half-finished entries). Quiet: no toast; a section that cannot
  // save yet (a required field is still empty) stays unsaved and the Save button shows it. An approved routing
  // is left out (autoSave: false).
  const runAuto = async () => {
    if (busy.current) return
    const sections = Object.keys(dirtyRef.current).filter(s => dirtyRef.current[s] && handles.current.get(s)?.autoSave !== false)
    if (!sections.length) return
    busy.current = true
    setAutoState('saving')
    let ok = true
    for (const s of sections) {
      try { await handles.current.get(s)?.save(true) } catch { ok = false }
    }
    busy.current = false
    setAutoState(ok ? 'saved' : 'failed')
  }
  const runAutoRef = useRef(runAuto)
  runAutoRef.current = runAuto
  useEffect(() => {
    if (!editing) return
    const leave = () => { if (document.visibilityState === 'hidden') void runAutoRef.current() }
    // A tab was pressed: what was typed before is finished (a moment later, so the field's last value is in)
    const tabPressed = (e: Event) => { if ((e.target as Element | null)?.closest?.('[role="tab"]')) window.setTimeout(() => void runAutoRef.current(), 300) }
    document.addEventListener('visibilitychange', leave)
    document.addEventListener('click', tabPressed, true)
    return () => {
      document.removeEventListener('visibilitychange', leave)
      document.removeEventListener('click', tabPressed, true)
    }
  }, [editing])

  const discardAll = () => {
    for (const s of Object.keys(dirtyRef.current)) if (dirtyRef.current[s]) handles.current.get(s)?.discard()
    setDirtyMap({})
  }

  const value: EditModeValue = {
    editing,
    scoped: true,
    requestEdit: () => setEditing(true),
    stopEdit: () => {
      if (!anyDirty) { setEditing(false); return }
      setPending({ what: 'switch to view mode', proceed: () => setEditing(false) })
    },
    setDirty: (section, d) => setDirtyMap(prev => (!!prev[section] === d ? prev : { ...prev, [section]: d })),
    registerSection: (section, handle) => { if (handle) handles.current.set(section, handle); else handles.current.delete(section) },
    dirtyCount: dirtySections.length,
    saveAll,
    saving,
    autoState,
    saveNow: () => { window.setTimeout(() => void runAutoRef.current(), 300) },
  }

  const close = (cancelled: boolean) => {
    const p = pending
    setPending(null)
    if (cancelled) p?.cancel?.()
  }

  return (
    <EditModeContext.Provider value={value}>
      {children}
      <Modal open={!!pending} onOpenChange={o => { if (!o) close(true) }} title="Save your changes?" size="sm"
        footer={<>
          <Button variant="outline" disabled={saving} onClick={() => close(true)}>Cancel</Button>
          <Button variant="outline" disabled={saving} className="border-red-300 text-red-700 hover:bg-red-50"
            onClick={() => { const p = pending; discardAll(); setPending(null); p?.proceed() }}>
            Don't save
          </Button>
          <Button disabled={saving}
            onClick={async () => {
              const p = pending
              if (await saveAll()) { setPending(null); p?.proceed() }
            }}>
            <Save className="mr-1.5 h-4 w-4" />{saving ? 'Saving…' : 'Save'}
          </Button>
        </>}>
        <p className="text-sm">
          You have unsaved changes in <b>{dirtySections.map(label).join(', ')}</b>. Save them before you {pending?.what}?
        </p>
      </Modal>
    </EditModeContext.Provider>
  )
}

/** Edit ↔ View and Save, for the item page's sticky top bar. */
export function EditModeActions() {
  const { editing, requestEdit, stopEdit, dirtyCount, saveAll, saving, autoState } = useEditMode()
  if (!editing) {
    return <Button onClick={requestEdit}><Pencil className="mr-2 h-4 w-4" />Edit</Button>
  }
  return (
    <>
      {autoState === 'saved' && !dirtyCount && (
        <span className="text-xs font-medium text-muted-foreground" role="status">Saved automatically</span>
      )}
      {autoState === 'saving' && <span className="text-xs font-medium text-muted-foreground" role="status">Saving…</span>}
      {autoState === 'failed' && !!dirtyCount && (
        <span className="text-xs font-medium text-red-700" role="status">Could not save by itself — check the fields, then press Save</span>
      )}
      {dirtyCount || saving ? (
        <Button onClick={() => saveAll()} disabled={saving} title="Save every changed tab">
          <Save className="mr-2 h-4 w-4" />{saving ? 'Saving…' : `Save (${dirtyCount})`}
        </Button>
      ) : (
        <Button variant="outline" disabled className="text-muted-foreground" title="Nothing to save">
          <Save className="mr-2 h-4 w-4" />No changes
        </Button>
      )}
      <Button variant="outline" onClick={stopEdit}><Eye className="mr-2 h-4 w-4" />View</Button>
    </>
  )
}

/** "Edit mode" badge next to the item name (with the number of unsaved tabs). */
export function EditingPill() {
  const { editing, dirtyCount } = useEditMode()
  if (!editing) return null
  return (
    <span className="app-state-enter inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-semibold text-primary-foreground">
      <Pencil className="h-3.5 w-3.5" aria-hidden />Edit mode{dirtyCount ? ` · ${dirtyCount} unsaved` : ''}
    </span>
  )
}

/** "Revert" with a required reason (kept in the audit log); shown only to roles holding `permission`. */
export function RevertButton({ what, permission, consequence, onRevert, isPending, size = 'sm' }: {
  /** e.g. 'routing approval' */
  what: string
  /** Permission that allows it, e.g. 'routings.revert' (Admin → Roles & Permissions) */
  permission: string
  /** What happens after reverting, shown in the warning */
  consequence: string
  onRevert: (reason: string) => void
  isPending?: boolean
  size?: 'sm' | 'default'
}) {
  const { can } = usePermissions()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  if (!can(permission)) return null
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
