// The plain rules behind the machine and probing panels of the Code step: the machine form turned into what the server
// takes (or a message), the work zero typed from the machine's position screen, and the probing templates kept in this
// browser (they are the shop's own words). The server checks everything again.
import type { CamMachineBody, CamProbeKind, CamProbeTemplate } from './api'

export interface MachineForm {
  name: string; control: string; travelX: string; travelY: string; travelZ: string; coordSign: 'NEGATIVE' | 'POSITIVE'
  maxRpm: string; maxFeed: string; rapidRate: string; toolChangeSec: string; toolPockets: string
  rotary: 'NONE' | 'A' | 'B' | 'AB'; machineType: string
}
export const EMPTY_MACHINE: MachineForm = {
  name: '', control: 'FANUC', travelX: '', travelY: '', travelZ: '', coordSign: 'NEGATIVE', maxRpm: '', maxFeed: '', rapidRate: '', toolChangeSec: '6', toolPockets: '', rotary: 'NONE', machineType: '',
}

const n = (v: string) => (v.trim() === '' ? NaN : Number(v))

/** The body to save, or what is missing */
export function buildMachine(f: MachineForm): { body: CamMachineBody } | { error: string } {
  if (!f.name.trim()) return { error: 'Give the machine a name' }
  const t = [['X travel', f.travelX], ['Y travel', f.travelY], ['Z travel', f.travelZ]] as const
  for (const [label, v] of t) if (!(n(v) > 0)) return { error: `${label} must be a number above 0 (mm)` }
  if (!(n(f.maxRpm) >= 10)) return { error: 'Give the highest spindle speed (rpm)' }
  if (!(n(f.maxFeed) >= 10)) return { error: 'Give the highest cutting feed (mm/min)' }
  if (!(n(f.rapidRate) >= 100)) return { error: 'Give the rapid rate (mm/min)' }
  if (!(n(f.toolChangeSec) >= 0)) return { error: 'Give the time of one tool change (seconds)' }
  if (!(Number.isInteger(n(f.toolPockets)) && n(f.toolPockets) >= 1)) return { error: 'Give the number of tool pockets (a whole number)' }
  return {
    body: {
      name: f.name.trim(), control: f.control, travelX: n(f.travelX), travelY: n(f.travelY), travelZ: n(f.travelZ), coordSign: f.coordSign,
      maxRpm: n(f.maxRpm), maxFeed: n(f.maxFeed), rapidRate: n(f.rapidRate), toolChangeSec: n(f.toolChangeSec), toolPockets: n(f.toolPockets),
      rotary: f.rotary, machineType: f.machineType || null,
    },
  }
}

/** The machine position of the work offset typed as three texts: all three, or the travel is not checked */
export function parseZero(x: string, y: string, z: string): { zero: { x: number; y: number; z: number } } | { zero: null; error?: string } {
  const v = [x, y, z].map(n)
  if (v.every(Number.isNaN)) return { zero: null }
  if (v.some(a => !Number.isFinite(a))) return { zero: null, error: 'Type all three of X, Y and Z of the work offset, or none' }
  return { zero: { x: v[0], y: v[1], z: v[2] } }
}

export interface ProbeForm { kind: CamProbeKind; on: boolean; lines: string; x: string; y: string; z: string; d: string }
export const PROBE_TITLES: Record<CamProbeKind, string> = { CORNER: 'Find a corner', BORE: 'Find a bore centre', BOSS: 'Find a boss centre' }
export const EMPTY_PROBES: ProbeForm[] = (['CORNER', 'BORE', 'BOSS'] as const).map(kind => ({ kind, on: false, lines: '', x: '', y: '', z: '', d: '' }))

/** The templates switched on, as the server takes them; refused here when nothing is on or a template is empty */
export function buildProbes(forms: ProbeForm[]): { templates: CamProbeTemplate[] } | { error: string } {
  const on = forms.filter(f => f.on)
  if (!on.length) return { error: 'Switch on at least one probing routine' }
  const templates: CamProbeTemplate[] = []
  for (const f of on) {
    const lines = f.lines.split('\n').map(l => l.trim()).filter(Boolean)
    if (!lines.length) return { error: `${PROBE_TITLES[f.kind]}: type your machine's macro call lines first` }
    const t: CamProbeTemplate = { kind: f.kind, lines }
    for (const k of ['x', 'y', 'z', 'd'] as const) {
      const raw = f[k].trim()
      if (raw !== '') { const v = Number(raw); if (!Number.isFinite(v)) return { error: `${PROBE_TITLES[f.kind]}: ${k.toUpperCase()} must be a number` }; t[k] = v }
    }
    templates.push(t)
  }
  return { templates }
}

const KEY = 'cam-probing-templates'
/** The shop's own template words stay in this browser (nothing secret in them) */
export function loadProbes(): ProbeForm[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as ProbeForm[] | null
    if (Array.isArray(saved)) return EMPTY_PROBES.map(e => ({ ...e, ...(saved.find(s => s.kind === e.kind) ?? {}) }))
  } catch { /* use the empty forms */ }
  return EMPTY_PROBES
}
export const saveProbes = (forms: ProbeForm[]) => { try { localStorage.setItem(KEY, JSON.stringify(forms)) } catch { /* not kept */ } }

/** Is this program tab a milling program (the machine check does not read lathe code) */
export const isMillTab = (id: string) => !id.includes('lathe')

export const rupees = (v: number) => `Rs ${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
