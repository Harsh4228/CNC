// Keyboard shortcuts for the shop-floor screens (a tablet with a keyboard, or a PC at the machine).
// Keys are single characters or names (Enter, Escape, ArrowLeft, Space, …), case-insensitive; "?" works too.
// Ignored while typing in a box, with Ctrl / Alt / Meta held (browser shortcuts stay), or when disabled.
import { useEffect, useRef } from 'react'
import { useIsActiveTab } from '@/components/shared/tabsCore'

export type HotkeyMap = Record<string, (e: KeyboardEvent) => void>

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

/** skipWhenDialog: screen-level keys stay quiet while a pop-up is open (the pop-up has its own keys) */
export function useHotkeys(map: HotkeyMap, enabled = true, opts: { allowInInputs?: boolean; skipWhenDialog?: boolean } = {}) {
  const ref = useRef(map)
  ref.current = map
  // A page in a hidden app tab keeps quiet
  const activeTab = useIsActiveTab()
  enabled = enabled && activeTab
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return
      if (!opts.allowInInputs && typing(e.target)) return
      if (opts.skipWhenDialog && document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      const name = e.key === ' ' ? 'space' : e.key.toLowerCase()
      const fn = ref.current[name]
      if (!fn) return
      e.preventDefault()
      fn(e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled, opts.allowInInputs, opts.skipWhenDialog])
}
