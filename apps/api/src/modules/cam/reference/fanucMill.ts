// Public facts about how a Fanuc-style milling program is laid out. Short facts, each with its source and how far it can be trusted.
// Nothing is copied from a manual: the lines below are ordinary program words. Only LAYOUT and SAFETY lines are described,
// never cutting strategy. Rules the code writes are listed in `FANUC_STD_RULES` (id is used by fanucStd.ts and its tests).
// Honest limit: NO Fanuc primary manual (for example B-64304EN) could be read. The sources are Haas workbooks (a Fanuc-like control),
// university course notes, Fanuc India training slides and one blog. See docs/cam-fanuc-style.md.
import type { Sourced } from './types'

export interface FanucStdRule extends Sourced {
  id: string
  /** What the line or choice is */
  topic: string
  /** The short fact, in our words */
  fact: string
  /** Rules the program style writes (true) or only describes (false) */
  written: boolean
  /** More source ids that agree */
  alsoSource?: string[]
}

export const FANUC_STD_RULES: FanucStdRule[] = [
  { id: 'percent-and-o', topic: 'Program header', fact: 'The program starts and ends with a percent sign on its own line; then the O number with a comment in brackets.', written: false, source: 'libretexts-cnc-structure', alsoSource: ['haas-mill-workbook', 'psu-haas-workbook'], confidence: 'high', note: 'Our default output already does this; the style leaves it as it is.' },
  { id: 'safe-start', topic: 'Safe start line', fact: 'One line sets plane, units, cancels cutter compensation (G40), tool length (G49) and canned cycles (G80), and sets absolute (G90). Order of words in sources: G17 first, then units, then G40 G49 G80 G90.', written: true, source: 'libretexts-cnc-structure', alsoSource: ['imd-fanuc-toolchange'], confidence: 'medium', note: 'G94 (feed per minute) is added by us, as the Fanuc India slide line "G21 G94" shows. G54 is not on this line: it goes on the position line.' },
  { id: 'tool-call', topic: 'Tool change', fact: 'T and M06 in one block: "T1 M06". The tool change itself needs only M06; a Z return before it is a habit, not a must.', written: false, source: 'haas-mill-workbook', alsoSource: ['fanuc-india-slides', 'libretexts-cnc-structure'], confidence: 'high', note: 'Our default output already writes T.. M06.' },
  { id: 'position-line', topic: 'Position and spindle line', fact: 'After the tool change: G90 with the work offset and a rapid to X Y, with the spindle speed and M03 on the same line.', written: true, source: 'haas-mill-workbook', alsoSource: ['imd-fanuc-toolchange'], confidence: 'high', note: 'Sample line "G90 G54 G00 X.. Y.. S.. M03" in the Haas workbook. Fanuc India slides put G90 G54 G00 on its own line: layout only. Taps are not given M03 here because the tap cycle starts its own spindle.' },
  { id: 'length-offset', topic: 'Tool length offset', fact: 'G43 with H (the tool length register) and then Z; coolant on (M08) on the same line.', written: true, source: 'haas-mill-workbook', alsoSource: ['fanuc-india-slides'], confidence: 'high', note: 'Word order "G43 H.. Z.. M08" as in the Haas workbook and Fanuc India slide.' },
  { id: 'tool-end', topic: 'End of a tool', fact: 'Cancel the canned cycle (G80), rapid up with coolant off (M09), spindle off (M05), return Z to the reference point with G91 G28 Z0. and go back to G90.', written: false, source: 'haas-mill-workbook', alsoSource: ['libretexts-cnc-structure'], confidence: 'high', note: 'Our default output already writes this order. M05 may sit on the G28 line in the Haas sample: layout only, kept as is.' },
  { id: 'cancel-g49', topic: 'Cancel the length offset before the return', fact: 'VARIANT. Haas says G28, M30 and Reset cancel the tool length offset; a Fanuc-focused article advises an explicit G49 before the return and not to rely on it.', written: true, source: 'haas-mill-workbook', alsoSource: ['imd-fanuc-toolchange'], confidence: 'medium', note: 'Offered as an option, on by default (harmless if already cancelled).' },
  { id: 'return-g28-g30', topic: 'Return word: G28 or G30', fact: 'VARIANT. G28 goes to the first reference point (machine zero). G30 goes to the second reference point (G30 without P is the second on Fanuc, the builder may set it as the tool change height). Always incremental (G91) so it cannot drive through the part.', written: true, source: 'imd-fanuc-toolchange', alsoSource: ['haas-mill-workbook'], confidence: 'low', note: 'The G30 detail comes from a blog only; confirm the second reference point on your machine before using G30.' },
  { id: 'return-xy', topic: 'End of program: Z only, or Z then X Y', fact: 'VARIANT. Course notes and the Fanuc India slide send Z home first and then X and Y. The Haas sample sends Z (or Y and Z) home only. Never send X Y before Z is clear.', written: true, source: 'libretexts-cnc-structure', alsoSource: ['fanuc-india-slides', 'haas-mill-workbook'], confidence: 'medium', note: 'Option, default Z then X Y (two of three sources).' },
  { id: 'no-stop-before-end', topic: 'No optional stop right before M30', fact: 'The last tool is followed directly by M30; an optional stop (M01) belongs between tools.', written: true, source: 'haas-mill-workbook', alsoSource: ['libretexts-cnc-structure'], confidence: 'medium', note: 'Option: keep the M01 if you want a stop before the end.' },
  { id: 'end-m30', topic: 'Program end', fact: 'M30 ends the program and rewinds it; the closing percent sign follows on its own line.', written: false, source: 'libretexts-cnc-structure', alsoSource: ['haas-mill-workbook', 'fanuc-india-slides'], confidence: 'high', note: 'Our default output already ends this way.' },
  { id: 'm99-not-found', topic: 'M99 as the end', fact: 'No source read here describes M99 for a main program (it ends a sub-program or loops a main one). The style never writes M99.', written: false, source: 'libretexts-cnc-structure', confidence: 'low', note: 'NOT FOUND in the sources read.' },
  { id: 'm19-not-found', topic: 'Spindle orientation (M19) before the change', fact: 'No source read here says M19 is needed in the program; the one that mentions it says orientation is done by the builder\'s own change routine. The style never writes M19.', written: false, source: 'imd-fanuc-toolchange', confidence: 'low', note: 'NOT FOUND in the sources read. If your machine needs M19, add it as a user word.' },
]

/** The choices where the sources disagree, in plain words (shown beside the style in CAM settings) */
export const FANUC_STD_VARIANTS = [
  { key: 'returnWord', rule: 'return-g28-g30', label: 'Go home with', choices: [
    { value: 'G28', plain: 'G28: the first reference point (machine zero). The usual choice.' },
    { value: 'G30', plain: 'G30 P2: the second reference point. Only if your builder set it as the tool change height.' },
  ] },
  { key: 'endReturn', rule: 'return-xy', label: 'At the program end', choices: [
    { value: 'Z_THEN_XY', plain: 'Z home, then X and Y home (course notes, Fanuc India slide).' },
    { value: 'Z', plain: 'Z home only (the Haas sample).' },
  ] },
  { key: 'cancelG49', rule: 'cancel-g49', label: 'Cancel tool length (G49) before going home', choices: [
    { value: true, plain: 'Yes: write G49 first, do not rely on G28 to cancel it.' },
    { value: false, plain: 'No: the control cancels it with G28.' },
  ] },
  { key: 'keepStopBeforeEnd', rule: 'no-stop-before-end', label: 'Optional stop (M01) right before M30', choices: [
    { value: false, plain: 'Leave it out (the sources end on M30 directly).' },
    { value: true, plain: 'Keep it (as our default program does).' },
  ] },
] as const
