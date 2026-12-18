// Control profiles: which M-codes are the control's own (standard) and which are the machine builder's.
// Builder codes are EXAMPLES from published lists. They differ by model, option and year: confirm on your machine.
import type { Sourced } from './types'

export interface MCode extends Sourced { code: string; meaning: string }

export type ControlId = 'FANUC' | 'SIEMENS' | 'HAAS' | 'MITSUBISHI' | 'HEIDENHAIN'
export interface ControlProfile {
  id: ControlId
  name: string
  /** The long-standing standard set of this control */
  standard: MCode[]
  /** Everything the builder decides is NOT here: see BUILDER_EXAMPLES */
  builderNote: string
}

const m = (code: string, meaning: string, source: string, confidence: MCode['confidence'] = 'medium', note?: string): MCode => ({ code, meaning, source, confidence, note })
const iso = (source: string): MCode[] => [
  m('M00', 'Program stop', 'iso-6983', 'high'), m('M01', 'Optional stop', 'iso-6983', 'high'), m('M02', 'End of program', 'iso-6983', 'high'),
  m('M03', 'Spindle on, clockwise', 'iso-6983', 'high'), m('M04', 'Spindle on, counter-clockwise', 'iso-6983', 'high'), m('M05', 'Spindle stop', 'iso-6983', 'high'),
  m('M06', 'Tool change', 'iso-6983', 'high'), m('M08', 'Coolant on', source), m('M09', 'Coolant off', source), m('M30', 'End of program and rewind', 'iso-6983', 'high'),
]

export const CONTROL_PROFILES: ControlProfile[] = [
  {
    id: 'FANUC', name: 'Fanuc 0i / 31i',
    standard: [...iso('fanuc-manual'), m('M19', 'Spindle orientation (option)', 'fanuc-manual'), m('M98', 'Call subprogram', 'fanuc-manual'), m('M99', 'End of subprogram / return', 'fanuc-manual')],
    builderNote: 'Fanuc fixes M00 to M09, M30, M98 and M99. Chuck, tailstock, live tool, C-axis clamp, door and part catcher are the machine builder\'s.',
  },
  {
    id: 'SIEMENS', name: 'Siemens 828D / 840D',
    standard: [...iso('siemens-prog'), m('M17', 'End of subprogram', 'siemens-prog'), m('M19', 'Spindle positioning', 'siemens-prog'), m('M40', 'Gear stage automatic', 'siemens-prog'), m('M41', 'Gear stage 1', 'siemens-prog'), m('M42', 'Gear stage 2', 'siemens-prog'), m('M70', 'Spindle as a rotary axis (C axis)', 'siemens-prog', 'low', 'Builders often change this: check the PLC list.')],
    builderNote: 'Siemens predefines the set above; M7/M8/M9 coolant and the rest of M-codes beyond M17 are set by the builder\'s PLC.',
  },
  {
    id: 'HAAS', name: 'Haas NGC',
    standard: [
      m('M00', 'Program stop', 'haas-mill-m'), m('M01', 'Optional stop', 'haas-mill-m'), m('M03', 'Spindle forward', 'haas-lathe-m', 'high'), m('M04', 'Spindle reverse', 'haas-lathe-m', 'high'),
      m('M05', 'Spindle stop', 'haas-lathe-m', 'high'), m('M06', 'Tool change (mill)', 'haas-mill-m'), m('M08', 'Coolant on', 'haas-lathe-m', 'high'), m('M09', 'Coolant off', 'haas-lathe-m', 'high'),
      m('M19', 'Spindle orientation (option)', 'haas-lathe-m', 'high'), m('M30', 'End of program and rewind', 'haas-mill-m'), m('M97', 'Local subprogram call', 'haas-mill-m', 'low'),
      m('M98', 'Subprogram call', 'haas-mill-m'), m('M99', 'Subprogram return / loop', 'haas-mill-m'),
      m('M133', 'Live tool forward (option)', 'haas-lathe-m', 'high'), m('M134', 'Live tool reverse (option)', 'haas-lathe-m', 'high'), m('M135', 'Live tool stop (option)', 'haas-lathe-m', 'high'),
      m('M35', 'Parts catcher to part-off position', 'haas-lathe-m', 'high'), m('M36', 'Parts catcher on (option)', 'haas-lathe-m', 'high'), m('M37', 'Parts catcher off (option)', 'haas-lathe-m', 'high'),
    ],
    builderNote: 'Haas is its own builder, so its live-tool and part-catcher codes are published in one manual. Other builders differ.',
  },
  {
    id: 'MITSUBISHI', name: 'Mitsubishi M70 / M80',
    standard: [...iso('mitsubishi-m70'), m('M98', 'Call subprogram', 'mitsubishi-m70'), m('M99', 'End of subprogram / return', 'mitsubishi-m70')],
    builderNote: 'Mitsubishi follows the Fanuc-style set; chuck, live tool and the rest come from the builder.',
  },
  {
    id: 'HEIDENHAIN', name: 'Heidenhain TNC',
    standard: [
      m('M03', 'Spindle on, clockwise', 'heidenhain-tnc'), m('M04', 'Spindle on, counter-clockwise', 'heidenhain-tnc'), m('M05', 'Spindle stop', 'heidenhain-tnc'),
      m('M06', 'Tool change', 'heidenhain-tnc'), m('M08', 'Coolant on', 'heidenhain-tnc'), m('M09', 'Coolant off', 'heidenhain-tnc'),
      m('M13', 'Spindle clockwise and coolant on', 'heidenhain-tnc'), m('M14', 'Spindle counter-clockwise and coolant on', 'heidenhain-tnc'), m('M30', 'End of program', 'heidenhain-tnc'),
    ],
    builderNote: 'Heidenhain defines a fixed set; the machine builder adds more through the PLC.',
  },
]

/** What a lathe function maps to in the CAM lathe options (live tool, C axis, part catcher) */
export type LatheFunction = 'liveOn' | 'liveOff' | 'driveOn' | 'driveOff' | 'cClamp' | 'cUnclamp' | 'catcherOut' | 'catcherIn'

export interface BuilderExample extends Sourced {
  id: string
  builder: string
  /** Where the code applies: the model or option the published list is for */
  scope: string
  codes: Partial<Record<LatheFunction, string>>
  /** Other published codes of the builder worth knowing, not mapped to a CAM option */
  other: { code: string; meaning: string }[]
}

/** Always shown with "builder default, confirm on your machine". A code the list did not give stays out: nothing is guessed. */
export const BUILDER_EXAMPLES: BuilderExample[] = [
  { id: 'haas-lathe', builder: 'Haas (lathe, live tool option)', scope: 'Haas lathe with the live tool option', source: 'haas-lathe-m', confidence: 'high',
    codes: { liveOn: 'M133', liveOff: 'M135', catcherOut: 'M36', catcherIn: 'M37' },
    other: [{ code: 'M134', meaning: 'Live tool reverse' }, { code: 'M35', meaning: 'Parts catcher to part-off position' }, { code: 'M19', meaning: 'Spindle orientation' }],
    note: 'M133 starts the live tool forward; M135 stops it. Haas engages the C axis with a separate code that this research did not confirm, so it is left empty.' },
  { id: 'okuma-lathe', builder: 'Okuma (multi-machine list)', scope: 'Okuma list covering several lathes; options vary', source: 'okuma-mcodes', confidence: 'medium',
    codes: { liveOn: 'M13', liveOff: 'M12', catcherOut: 'M77', catcherIn: 'M76' },
    other: [{ code: 'M83', meaning: 'Chuck clamp' }, { code: 'M84', meaning: 'Chuck unclamp' }, { code: 'M55', meaning: 'Tailstock spindle retract' }, { code: 'M56', meaning: 'Tailstock spindle advance' },
      { code: 'M90', meaning: 'Front door or cover close' }, { code: 'M91', meaning: 'Front door or cover open' }, { code: 'M19', meaning: 'Oriented spindle position' }, { code: 'M14', meaning: 'M-tool spindle counter-clockwise' }],
    note: 'Okuma calls the live tool spindle the "M-tool spindle": M13 clockwise, M14 counter-clockwise, M12 stop.' },
  { id: 'okuma-lb-c', builder: 'Okuma LB (C axis)', scope: 'Okuma LB2000 turning centre', source: 'okuma-lb', confidence: 'low',
    codes: { cClamp: 'M147', cUnclamp: 'M146' },
    other: [{ code: 'M141', meaning: 'C axis clamp or not (not modal)' }, { code: 'M48', meaning: 'Spindle override ignore cancel (NOT a part catcher on Okuma)' }, { code: 'M49', meaning: 'Spindle override ignore (NOT a part catcher on Okuma)' }],
    note: 'Seen only in a search extract. It shows why codes differ by builder: M48 / M49 mean something else here than on Mazak.' },
  { id: 'mazak-integrex3', builder: 'Mazak INTEGREX III', scope: 'INTEGREX 300 / 400 III series', source: 'mazak-integrex3', confidence: 'low',
    codes: { catcherOut: 'M48', catcherIn: 'M49' },
    other: [{ code: 'M45', meaning: 'Air blow on' }],
    note: 'Other Mazak controls give M45 a different meaning: confirm in your machine\'s list.' },
  { id: 'takisawa', builder: 'Takisawa (Fanuc-style list)', scope: 'Takisawa M series list', source: 'takisawa-m', confidence: 'low',
    codes: {}, other: [{ code: 'M68', meaning: 'Chuck clamp' }, { code: 'M69', meaning: 'Chuck unclamp' }],
    note: 'Chuck codes only; no live tool or catcher code was found in the extract.' },
]
export const BUILDERS_NOT_FOUND = ['Doosan', 'DMG Mori', 'Tsugami', 'Citizen', 'Star', 'BFW', 'Jyoti', 'Ace', 'LMW']
