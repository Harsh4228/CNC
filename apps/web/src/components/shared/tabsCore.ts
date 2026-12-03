// Shared bits of the in-app tabs (AppTabs.tsx), in their own file so hooks and pages can use them without importing
// the tab host (which imports every route).
import { createContext, useContext } from 'react'

/** Is the page this component is in the tab on screen? (hidden tabs stay mounted) */
export const TabActiveContext = createContext(true)
export const useIsActiveTab = () => useContext(TabActiveContext)

/** Navigation started by the tabs themselves (switch / open / close): never "leave this page?" — the page stays alive */
export const tabNavigation = { on: false }
