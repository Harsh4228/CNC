// Shared bits of the in-app tabs (AppTabs.tsx), in their own file so hooks and pages can use them without importing
// the tab host (which imports every route).
import { createContext, useContext } from 'react'

/** Is the page this component is in the tab on screen? (hidden tabs stay mounted) */
export const TabActiveContext = createContext(true)
export const useIsActiveTab = () => useContext(TabActiveContext)

/** Navigation started by the tabs themselves (switch / open / close): never "leave this page?" — the page stays alive */
export const tabNavigation = { on: false }

/**
 * The tab's name from the page: `data-tab-title` when the page sets one, else its main heading (h1, not one inside
 * a dialog). Text pieces of the heading are joined with spaces (a heading made of label + value elements would
 * otherwise read "Part codeGJ-1001"), and the name is kept short.
 */
export function pageTitle(pane: ParentNode): string {
  const named = pane.querySelector('[data-tab-title]')?.getAttribute('data-tab-title')?.trim()
  if (named) return named.slice(0, 60)
  const h1 = [...pane.querySelectorAll('h1')].find(h => !h.closest('[role="dialog"]'))
  if (!h1) return ''
  const parts: string[] = []
  const walk = (node: Node) => {
    if (node.nodeType === 3) { parts.push(node.textContent ?? ''); return }
    if (node instanceof Element && (node.getAttribute('aria-hidden') === 'true' || node.classList.contains('sr-only'))) return
    node.childNodes.forEach(walk)
    if (node instanceof Element && node !== h1) parts.push(' ')
  }
  walk(h1)
  return parts.join('').replace(/\s+/g, ' ').trim().slice(0, 60)
}
