// The View / Edit mode state shared by the item page (see EditMode.tsx for the provider and UI).
// Kept in its own module without components: hot-reloading the UI file then never creates a second context,
// which would leave some sections thinking they are editable while the page is in view mode.
import { createContext, useContext } from 'react'

export interface EditModeValue {
  editing: boolean
  /** Ask to enter edit mode (shows the confirm) */
  requestEdit: () => void
  stopEdit: () => void
  /** Sections with unsaved changes register here; "Done" warns while any is dirty */
  setDirty: (section: string, dirty: boolean) => void
}

/** Outside a provider (other pages) everything stays editable, as before. */
export const EditModeContext = createContext<EditModeValue>({
  editing: true, requestEdit: () => {}, stopEdit: () => {}, setDirty: () => {},
})

export const useEditMode = () => useContext(EditModeContext)

/**
 * Inputs in edit mode: clearly marked as editable (indigo tint + border). Yellow / amber stays reserved for
 * warnings, so the two never mix up.
 */
export const EDITABLE = 'border-indigo-300 bg-indigo-50/50 focus-visible:ring-indigo-400 dark:bg-indigo-950/20'
/** A field whose value was changed and is not saved yet */
export const CHANGED = '!border-sky-500 !bg-sky-100 ring-1 ring-sky-400'
/** Buttons that open / start editing something (same indigo as the editable fields) */
export const EDIT_ACTION = 'border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
