// The View / Edit mode state shared by the item page (see EditMode.tsx for the provider and UI).
// Kept in its own module without components: hot-reloading the UI file then never creates a second context,
// which would leave some sections thinking they are editable while the page is in view mode.
import { createContext, useContext, useEffect, useRef } from 'react'

/** How the page saves / throws away one section's unsaved changes (top Save, unsaved-changes dialog). */
export interface SectionHandle {
  /** auto: the page saves by itself after a pause — a section must then not move the person (no jumping to a tab) */
  save: (auto?: boolean) => Promise<unknown>
  discard: () => void
  /** false: never saved by the page by itself (an approved routing: saving puts it back to Draft); default true */
  autoSave?: boolean
}

export interface EditModeValue {
  editing: boolean
  /** True inside an EditModeProvider (the item page); sections then leave saving to the page's Save */
  scoped: boolean
  /** Switch to edit mode (no confirm) */
  requestEdit: () => void
  /** Back to view mode; asks Save / Don't save / Cancel when something is unsaved */
  stopEdit: () => void
  /** Sections with unsaved changes register here */
  setDirty: (section: string, dirty: boolean) => void
  registerSection: (section: string, handle: SectionHandle | null) => void
  /** Number of sections with unsaved changes */
  dirtyCount: number
  /** Saves every section with unsaved changes; false if one failed */
  saveAll: () => Promise<boolean>
  saving: boolean
  /** State of the automatic save (shown beside Save) */
  autoState: 'idle' | 'saving' | 'saved' | 'failed'
  /** A section calls this when the person finishes a piece of work (moves to another step / tab): saves what changed */
  saveNow: () => void
}

/** Outside a provider (other pages) everything stays editable and each section saves itself, as before. */
export const EditModeContext = createContext<EditModeValue>({
  editing: true, scoped: false, requestEdit: () => {}, stopEdit: () => {}, setDirty: () => {},
  registerSection: () => {}, dirtyCount: 0, saveAll: async () => true, saving: false, autoState: 'idle', saveNow: () => {},
})

export const useEditMode = () => useContext(EditModeContext)

/**
 * Action buttons on an Edit-mode page show also in View mode: a click there switches to Edit mode first and then
 * does the action (the person never wonders where a button went). `withEdit(fn)` wraps an onClick.
 */
export function useEditAction() {
  const { editing, requestEdit } = useEditMode()
  return <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => {
    if (!editing) requestEdit()
    fn(...args)
  }
}

/**
 * Registers a section with the page: its dirty flag plus save / discard. The latest callbacks are always used
 * (kept in a ref), so a section can pass inline functions.
 */
export function useEditSection(section: string, dirty: boolean, handle: SectionHandle) {
  const { setDirty, registerSection } = useEditMode()
  const ref = useRef(handle)
  ref.current = handle
  useEffect(() => {
    registerSection(section, { save: (auto) => ref.current.save(auto), discard: () => ref.current.discard(), get autoSave() { return ref.current.autoSave } })
    return () => { registerSection(section, null); setDirty(section, false) }
  }, [section]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setDirty(section, dirty) }, [section, dirty]) // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Inputs in edit mode: clearly marked as editable (navy tint + border). Yellow / amber stays reserved for
 * warnings, so the two never mix up.
 */
export const EDITABLE = 'border-primary/40 bg-primary/5 focus-visible:ring-primary/40'
/** A field whose value was changed and is not saved yet */
export const CHANGED = '!border-sky-500 !bg-sky-100 ring-1 ring-sky-400'
/** Buttons that open / start editing something (same navy tint as the editable fields) */
export const EDIT_ACTION = 'border-primary/30 bg-primary/5 text-primary hover:bg-primary/10'
