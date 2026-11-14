// On-screen keyboard on tablets / phones: when a text field gets focus, the keyboard slides up and can hide it
// (the operator screens fill exactly the screen height). Once the keyboard is up, scroll the field into view inside
// whatever scrolls around it (the page, a dialog). Mouse-and-keyboard computers are left alone.
const TEXT_INPUT = 'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]):not([type=file]):not([type=color]), textarea, [contenteditable=true]'

export function keepFocusedFieldVisible() {
  if (typeof window === 'undefined' || !window.matchMedia?.('(pointer: coarse)').matches) return
  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement | null
    if (!el?.matches?.(TEXT_INPUT) || (el as HTMLInputElement).readOnly) return
    // Wait for the keyboard to finish opening (the viewport resizes) before measuring
    window.setTimeout(() => {
      if (document.activeElement !== el) return
      const r = el.getBoundingClientRect()
      const visibleBottom = window.visualViewport?.height ?? window.innerHeight
      if (r.top < 0 || r.bottom > visibleBottom - 8) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }, 300)
  })
}
