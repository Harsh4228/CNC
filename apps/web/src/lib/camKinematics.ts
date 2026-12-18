// The forms of the Machine simulation panel as plain rules: text fields -> the kinematics and the simulation setup the code takes (or a
// message in words). Nothing is guessed: an empty number is an error, not a zero. The server checks the kinematics again.
import type { CamMachine } from './api'
import { KINEMATICS_TEMPLATE, type CamKinematics } from './kinematics'
import type { Box, SimSetup } from './machineSim'

export interface KinForm {
  type: CamKinematics['type']; tiltAxis: 'A' | 'B'
  tiltSign: '1' | '-1'; tiltOffset: string; tiltMin: string; tiltMax: string
  turnSign: '1' | '-1'; turnOffset: string; turnMin: string; turnMax: string
  tpx: string; tpy: string; tpz: string; cx: string; cy: string
  wx: string; wy: string; wz: string; pivotToTip: string
  lx0: string; lx1: string; ly0: string; ly1: string; lz0: string; lz1: string
  tableOn: boolean; tableX: string; tableY: string; tableT: string; tableTop: string
  headOn: boolean; headX: string; headY: string; headH: string
  tcpName: string; tcpOn: string; tcpOff: string; tcpRef: string
  confirm: boolean
}
const s = (v: number) => String(v)

/** A form from the saved kinematics; without them, empty fields except the limits taken from the machine's travel (the person still checks them) */
export function kinToForm(k: CamKinematics | null, m?: Pick<CamMachine, 'travelX' | 'travelY' | 'travelZ' | 'coordSign'> | null): KinForm {
  const t = KINEMATICS_TEMPLATE
  const lim = (travel: string | undefined, a: [number, number]): [string, string] => {
    if (!m || !travel) return [s(a[0]), s(a[1])]
    const n = Number(travel)
    return m.coordSign === 'NEGATIVE' ? [s(-n), '0'] : ['0', s(n)]
  }
  if (!k) {
    const [x0, x1] = lim(m?.travelX, t.limits.x), [y0, y1] = lim(m?.travelY, t.limits.y), [z0, z1] = lim(m?.travelZ, t.limits.z)
    return {
      type: 'TABLE_TABLE', tiltAxis: 'A', tiltSign: '1', tiltOffset: '0', tiltMin: '', tiltMax: '', turnSign: '1', turnOffset: '0', turnMin: '-99999', turnMax: '99999',
      tpx: '', tpy: '', tpz: '', cx: '', cy: '', wx: '', wy: '', wz: '', pivotToTip: '0', lx0: x0, lx1: x1, ly0: y0, ly1: y1, lz0: z0, lz1: z1,
      tableOn: false, tableX: '', tableY: '', tableT: '', tableTop: '', headOn: false, headX: '', headY: '', headH: '', tcpName: '', tcpOn: '', tcpOff: '', tcpRef: '', confirm: false,
    }
  }
  return {
    type: k.type, tiltAxis: k.tiltAxis, tiltSign: s(k.tiltSign) as '1', tiltOffset: s(k.tiltOffset), tiltMin: s(k.tiltMin), tiltMax: s(k.tiltMax),
    turnSign: s(k.turnSign) as '1', turnOffset: s(k.turnOffset), turnMin: s(k.turnMin), turnMax: s(k.turnMax),
    tpx: s(k.tiltPivot.x), tpy: s(k.tiltPivot.y), tpz: s(k.tiltPivot.z), cx: s(k.turnPivot.x), cy: s(k.turnPivot.y),
    wx: s(k.workZero.x), wy: s(k.workZero.y), wz: s(k.workZero.z), pivotToTip: s(k.pivotToTip),
    lx0: s(k.limits.x[0]), lx1: s(k.limits.x[1]), ly0: s(k.limits.y[0]), ly1: s(k.limits.y[1]), lz0: s(k.limits.z[0]), lz1: s(k.limits.z[1]),
    tableOn: !!k.table, tableX: k.table ? s(k.table.sizeX) : '', tableY: k.table ? s(k.table.sizeY) : '', tableT: k.table ? s(k.table.thickness) : '', tableTop: k.table ? s(k.table.topZ) : '',
    headOn: !!k.head, headX: k.head ? s(k.head.sizeX) : '', headY: k.head ? s(k.head.sizeY) : '', headH: k.head ? s(k.head.height) : '',
    tcpName: k.tcp?.name ?? '', tcpOn: k.tcp?.on ?? '', tcpOff: k.tcp?.off ?? '', tcpRef: k.tcp?.manualRef ?? '', confirm: !!k.confirmedAt,
  }
}

const num = (v: string) => (v.trim() === '' ? NaN : Number(v))

/** The kinematics to save, or what is missing */
export function buildKin(f: KinForm): { body: CamKinematics & { confirm: boolean } } | { error: string } {
  const need = (label: string, v: string) => { if (!Number.isFinite(num(v))) throw new Error(`${label}: type a number`); return num(v) }
  try {
    const tiltMin = need('Tilt lowest angle', f.tiltMin), tiltMax = need('Tilt highest angle', f.tiltMax)
    const turnMin = need('Turn lowest angle', f.turnMin), turnMax = need('Turn highest angle', f.turnMax)
    if (tiltMin >= tiltMax) throw new Error('Tilt: the lowest angle must be below the highest')
    if (turnMin >= turnMax) throw new Error('Turn: the lowest angle must be below the highest')
    const lim = (a: string, lo: string, hi: string): [number, number] => {
      const l = need(`${a} lowest`, lo), h = need(`${a} highest`, hi)
      if (l >= h) throw new Error(`${a} travel: the lowest value must be below the highest`)
      return [l, h]
    }
    const tcpAny = f.tcpOn.trim() || f.tcpOff.trim() || f.tcpRef.trim() || f.tcpName.trim()
    const body: CamKinematics & { confirm: boolean } = {
      type: f.type, tiltAxis: f.tiltAxis, tiltSign: f.tiltSign === '-1' ? -1 : 1, tiltOffset: need('Tilt offset', f.tiltOffset), tiltMin, tiltMax,
      turnSign: f.turnSign === '-1' ? -1 : 1, turnOffset: need('Turn offset', f.turnOffset), turnMin, turnMax,
      tiltPivot: { x: need('Tilt pivot X', f.tpx), y: need('Tilt pivot Y', f.tpy), z: need('Tilt pivot Z', f.tpz) },
      turnPivot: { x: need('C axis X', f.cx), y: need('C axis Y', f.cy) },
      workZero: { x: need('Work zero X', f.wx), y: need('Work zero Y', f.wy), z: need('Work zero Z', f.wz) },
      pivotToTip: need('Pivot to tool tip', f.pivotToTip),
      limits: { x: lim('X', f.lx0, f.lx1), y: lim('Y', f.ly0, f.ly1), z: lim('Z', f.lz0, f.lz1) },
      table: f.tableOn ? { sizeX: need('Table size X', f.tableX), sizeY: need('Table size Y', f.tableY), thickness: need('Table thickness', f.tableT), topZ: need('Table top Z', f.tableTop) } : null,
      head: f.headOn ? { sizeX: need('Head width X', f.headX), sizeY: need('Head width Y', f.headY), height: need('Head height', f.headH) } : null,
      tcp: tcpAny ? { name: f.tcpName.trim(), on: f.tcpOn.trim(), off: f.tcpOff.trim(), manualRef: f.tcpRef.trim() } : null,
      confirm: f.confirm,
    }
    return { body }
  } catch (e) { return { error: (e as Error).message } }
}

// ---- simulation setup (kept in this browser: sizes only) -----------------------------------------------------------------------------
export interface BoxForm { name: string; x0: string; y0: string; z0: string; x1: string; y1: string; z1: string }
export interface SimForm { toolDia: string; toolLength: string; holderDia: string; holderLength: string; stock: BoxForm | null; fixtures: BoxForm[] }
export const EMPTY_BOX = (name: string): BoxForm => ({ name, x0: '', y0: '', z0: '', x1: '', y1: '', z1: '' })
export const EMPTY_SIM: SimForm = { toolDia: '', toolLength: '', holderDia: '', holderLength: '', stock: EMPTY_BOX('stock'), fixtures: [] }
export const MAX_FIXTURES = 6

const boxOf = (b: BoxForm, label: string): Box => {
  const v = [b.x0, b.y0, b.z0, b.x1, b.y1, b.z1].map(num)
  if (v.some(x => !Number.isFinite(x))) throw new Error(`${label}: type all six numbers (lowest and highest X, Y, Z in the part frame)`)
  if (v[0] >= v[3] || v[1] >= v[4] || v[2] >= v[5]) throw new Error(`${label}: each lowest value must be below its highest`)
  return { name: b.name.trim() || label, min: [v[0], v[1], v[2]], max: [v[3], v[4], v[5]] }
}

export function buildSim(f: SimForm): { setup: SimSetup } | { error: string } {
  try {
    const pos = (label: string, v: string) => { const n = num(v); if (!(n > 0)) throw new Error(`${label}: type a size above 0 (mm)`); return n }
    const toolDia = pos('Tool diameter', f.toolDia), toolLength = pos('Tool length below the holder', f.toolLength)
    const holderDia = pos('Holder diameter', f.holderDia), holderLength = pos('Holder length', f.holderLength)
    return { setup: { toolDia, toolLength, holderDia, holderLength, stock: f.stock ? boxOf(f.stock, 'Stock') : null, fixtures: f.fixtures.map((x, i) => boxOf(x, `Fixture ${i + 1}`)) } }
  } catch (e) { return { error: (e as Error).message } }
}

const KEY = 'cam-sim-setup'
export function loadSim(): SimForm {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as SimForm | null; if (v && typeof v.toolDia === 'string' && Array.isArray(v.fixtures)) return v } catch { /* use the empty form */ }
  return EMPTY_SIM
}
export const saveSim = (f: SimForm) => { try { localStorage.setItem(KEY, JSON.stringify(f)) } catch { /* private mode: not kept */ } }
