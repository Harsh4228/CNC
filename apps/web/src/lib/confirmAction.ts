// "Are you sure?" as the app's own dialog instead of the browser's confirm box: `await confirmAction('Delete X? …')`
// answers true / false. The browser box looks foreign, cannot say what will be lost the way our dialogs do, and once
// someone ticks "don't allow more dialogs" it answers "no" silently forever (Constitution 9.1).
// One question at a time; ConfirmHost (mounted once in RootLayout) shows it.

export interface ConfirmRequest { message: string; resolve: (ok: boolean) => void }

let current: ConfirmRequest | null = null
const listeners = new Set<() => void>()
const notify = () => { for (const listener of listeners) listener() }

/** Opens the confirm dialog with this question; resolves true on confirm, false on cancel / close */
export function confirmAction(message: string): Promise<boolean> {
  return new Promise((resolve) => {
    current?.resolve(false) // a newer question replaces one still open
    current = { message, resolve }
    notify()
  })
}

export const confirmStore = {
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
  get: () => current,
  settle(ok: boolean) {
    const request = current
    current = null
    notify()
    request?.resolve(ok)
  },
}

const DESTRUCTIVE = /^(delete|remove|discard|switch off|replace|end)\b/i
const VERB = /^(delete|remove|discard|release|approve|make|mark|change|replace|read|number|keep|end|tick)\b/i

/** "Delete the role X? This cannot be undone." → title "Delete the role X?", the rest as the description */
export function splitQuestion(message: string) {
  const q = message.indexOf('?')
  const title = q > 0 && q < 160 ? message.slice(0, q + 1) : 'Please confirm'
  const description = q > 0 && q < 160 ? message.slice(q + 1).trim() : message
  const verb = VERB.exec(title)?.[1]
  return {
    title,
    description,
    confirmLabel: verb ? verb[0].toUpperCase() + verb.slice(1).toLowerCase() : 'Continue',
    destructive: DESTRUCTIVE.test(title),
  }
}
