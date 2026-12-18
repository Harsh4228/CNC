// Work-zero probing, as the shop's own words. We do not know any control's probe macros (Renishaw, Blum, Marposs, a
// builder's own G65 numbers...), so none is written here. The person types, for each routine (find a corner, a bore
// centre, a boss), the macro call lines their machine wants, with {X} {Y} {Z} {D} where our numbers go. Those lines are put
// in the program right after the work offset line, between two marker comments, exactly as typed. A template that is empty,
// or that needs a number that was not given, is refused. The routine itself is the shop's: nothing here proves it works.
import { round3 } from './features'
import { PROBING_END, PROBING_START } from './machineCheck'

export const PROBE_KINDS = ['CORNER', 'BORE', 'BOSS'] as const
export type ProbeKind = (typeof PROBE_KINDS)[number]
export const PROBE_LABEL: Record<ProbeKind, string> = { CORNER: 'find a corner', BORE: 'find a bore centre', BOSS: 'find a boss centre' }
export const PLACEHOLDERS = ['X', 'Y', 'Z', 'D'] as const

export interface ProbeTemplate {
  kind: ProbeKind
  /** The shop's macro call lines, with {X} {Y} {Z} {D} where the numbers go */
  lines: string[]
  /** Where to look: approximate position of the corner / centre in the work frame, and the diameter for a bore or boss (mm) */
  x?: number; y?: number; z?: number; d?: number
}

export const PROBING_WARNING = 'The probing lines are your shop\'s own words, put in as typed. CAM does not know your control\'s probe macros and has not checked them or the probe\'s moves. Prove them on the machine with the tool and probe raised before use.'

export class ProbingError extends Error {}

const LINE_OK = /^[\x20-\x7E]+$/

/** The lines of one template with the numbers put in; throws a plain message when it cannot be made */
export function fillTemplate(t: ProbeTemplate): string[] {
  const what = PROBE_LABEL[t.kind]
  const lines = t.lines.map(l => l.trim()).filter(Boolean)
  if (!lines.length) throw new ProbingError(`The "${what}" template is empty. Type your machine's probing macro call for it (from the machine builder's or probe maker's manual).`)
  if (lines.length > 12) throw new ProbingError(`The "${what}" template has more than 12 lines.`)
  const given: Record<string, number | undefined> = { X: t.x, Y: t.y, Z: t.z, D: t.d }
  return lines.map((line, i) => {
    if (line.length > 120) throw new ProbingError(`Line ${i + 1} of the "${what}" template is longer than 120 characters.`)
    if (!LINE_OK.test(line)) throw new ProbingError(`Line ${i + 1} of the "${what}" template has a character that is not plain text.`)
    if (line.includes('%') || /^O\d/i.test(line)) throw new ProbingError(`Line ${i + 1} of the "${what}" template looks like a program start (% or an O number). Type only the macro call lines.`)
    return line.replace(/\{([^{}]*)\}/g, (_all, name: string) => {
      const key = name.trim().toUpperCase()
      if (!(PLACEHOLDERS as readonly string[]).includes(key)) throw new ProbingError(`Line ${i + 1} of the "${what}" template uses {${name}}. Only {X} {Y} {Z} {D} are filled in.`)
      const v = given[key]
      if (v === undefined || !Number.isFinite(v)) throw new ProbingError(`The "${what}" template needs {${key}} but no ${key} value was given. Type it in the probing panel.`)
      return String(round3(v))
    })
  })
}

/**
 * Puts the filled templates, in the order given, into the program right after its first work offset line (G54-G59, G54.1 P..).
 * No such line: refused, because the probe must run in the work offset it is meant to set.
 */
export function insertProbing(code: string, templates: ProbeTemplate[], control: string): { code: string; inserted: number; warning: string } {
  if (!templates.length) throw new ProbingError('Choose at least one probing routine.')
  const blocks = templates.map(t => ({ kind: t.kind, lines: fillTemplate(t) }))
  if (code.includes(PROBING_START)) throw new ProbingError('This program already has probing lines. Make the code again to start from a clean program.')
  const eol = code.includes('\r\n') ? '\r\n' : '\n'
  const all = code.split(/\r?\n/)
  const at = all.findIndex(l => /\bG5[4-9]\b|\bG54\.1\b|\bG154\b/i.test(l.replace(/\([^)]*\)/g, '').replace(/;.*$/, '')))
  if (at < 0) throw new ProbingError('There is no work offset line (G54 to G59) in this program, so there is no place to put the probing. Choose a work offset in Setup and make the code again.')
  const comment = (s: string) => (control === 'SIEMENS' ? `; ${s}` : `(${s})`)
  const add: string[] = [comment(PROBING_START + ' - YOUR SHOP OWN MACRO LINES, NOT CHECKED BY CAM')]
  for (const b of blocks) add.push(comment(b.kind), ...b.lines.map(l => l.toUpperCase()))
  add.push(comment(PROBING_END))
  all.splice(at + 1, 0, ...add)
  return { code: all.join(eol), inserted: add.length - 2 - blocks.length, warning: PROBING_WARNING }
}
