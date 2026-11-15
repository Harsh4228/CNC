// "/new" typed in a picker's search box: add a record of that picker's kind without leaving the screen.
// Pure (no React) so it is unit-tested.

export const NEW_COMMAND = '/new'

/**
 * "/new" or "/new Acme Castings" → { isCommand: true, name: 'Acme Castings' }.
 * Anything else (including "/newton") → { isCommand: false, name: the text }.
 */
export function parseNewCommand(text: string): { isCommand: boolean; name: string } {
  const t = (text ?? '').trim()
  const m = /^\/new(?:\s+(.*))?$/i.exec(t)
  return m ? { isCommand: true, name: (m[1] ?? '').trim() } : { isCommand: false, name: t }
}

/** Placeholder of a picker's search box that can add records, so people find the command. */
export const searchPlaceholderWithNew = (base: string) => `${base.replace(/\.{3}|…$/, '')}… or /new to add`
