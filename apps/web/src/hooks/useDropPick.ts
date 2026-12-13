import { useEffect } from 'react'

/**
 * A picked balloon / row is let go by a click anywhere else, or Escape. What the pick is used with (rows, the
 * drawing's toolbar, the style bar) carries data-keeps-pick.
 */
export function useDropPick(picked: string | null, drop: () => void) {
  useEffect(() => {
    if (!picked) return
    const click = (e: MouseEvent) => { if (!(e.target as Element).closest?.('[data-keeps-pick]')) drop() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') drop() }
    document.addEventListener('click', click)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('click', click); document.removeEventListener('keydown', key) }
  }, [picked]) // eslint-disable-line react-hooks/exhaustive-deps -- drop only clears state
}
