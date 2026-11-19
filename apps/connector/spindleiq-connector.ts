#!/usr/bin/env bun
/**
 * SpindleIQ Connector — runs on one PC in the shop, on the same network as the machines. Every few seconds it reads
 * each machine's control and reports state (running / idle / stopped / alarm), program, part count, spindle speed
 * and alarms to SpindleIQ, with that machine's connector key (SpindleIQ → machine → Machine connection).
 *
 * Sources:
 *   simulator  — a pretend machine, to test the whole chain without one
 *   mtconnect  — any MTConnect agent (Haas, Mazak, Okuma, DMG MORI…, Fanuc through an MTConnect adapter):
 *                address = the agent URL, e.g. http://192.168.1.60:5000, device = the device name (optional)
 *   fanuc      — FOCAS2 over Ethernet (Fanuc 0i / 30i / 31i / 32i with the Ethernet / FOCAS option enabled):
 *                address = the control's IP, port 8193. Needs Fanuc's 64-bit FOCAS library (Fwlib64.dll on Windows,
 *                libfwlib32.so on Linux) next to this file or in FOCAS_LIB — it comes with the control / from Fanuc
 *                or the machine builder and is licensed by Fanuc, so it is not shipped here.
 *
 * Run:   bun spindleiq-connector.ts                (config.json next to this file)
 *        bun spindleiq-connector.ts --test         (checks every key and machine once, then stops)
 * Build: bun build spindleiq-connector.ts --compile --outfile spindleiq-connector.exe
 *
 * When SpindleIQ cannot be reached, readings are kept in buffer.json and sent when it is back (up to 20 000).
 */
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'

export const VERSION = '1.0.0'
export type MachineState = 'RUNNING' | 'IDLE' | 'STOPPED' | 'ALARM' | 'OFFLINE'
export interface Reading {
  at: string
  state: MachineState
  program?: string | null
  partCount?: number | null
  spindleRpm?: number | null
  feedOverride?: number | null
  spindleLoad?: number | null
  alarm?: string | null
}
export interface MachineConfig { name: string; key: string; source: 'simulator' | 'mtconnect' | 'fanuc'; address?: string; port?: number; device?: string }
export interface Config { server: string; company: string; pollSeconds?: number; machines: MachineConfig[] }

// ── MTConnect ────────────────────────────────────────────────────────────────
const tag = (xml: string, name: string) => {
  const m = new RegExp(`<${name}\\b[^>]*>([^<]*)</${name}>`, 'i').exec(xml)
  return m ? m[1].trim() : null
}
const num = (v: string | null) => (v == null || v === '' || /UNAVAILABLE/i.test(v) ? null : Math.round(Number(v)))

/** An MTConnect /current answer → one reading (Execution → state; Condition Fault → ALARM) */
export function parseMtconnect(xml: string, device?: string): Reading {
  let doc = xml
  if (device) {
    const d = new RegExp(`<DeviceStream\\b[^>]*name="${device.replace(/[^\w.-]/g, '')}"[^>]*>([\\s\\S]*?)</DeviceStream>`, 'i').exec(xml)
    if (d) doc = d[1]
  }
  const execution = (tag(doc, 'Execution') ?? 'UNAVAILABLE').toUpperCase()
  const fault = /<Fault\b[^>]*>([^<]*)<\/Fault>/i.exec(doc)
  const availability = (tag(doc, 'Availability') ?? '').toUpperCase()
  const state: MachineState = fault ? 'ALARM'
    : availability === 'UNAVAILABLE' || execution === 'UNAVAILABLE' ? 'OFFLINE'
    : execution === 'ACTIVE' ? 'RUNNING'
    : execution === 'READY' ? 'IDLE'
    : 'STOPPED'                                     // INTERRUPTED, FEED_HOLD, STOPPED, OPTIONAL_STOP, PROGRAM_STOPPED…
  const prog = tag(doc, 'Program')
  return {
    at: new Date().toISOString(), state,
    program: prog && !/UNAVAILABLE/i.test(prog) ? prog.slice(0, 60) : null,
    partCount: num(tag(doc, 'PartCount')),
    spindleRpm: num(tag(doc, 'RotaryVelocity') ?? tag(doc, 'SpindleSpeed')),
    feedOverride: num(tag(doc, 'PathFeedrateOverride') ?? tag(doc, 'FeedrateOverride')),
    spindleLoad: num(tag(doc, 'Load')),
    alarm: fault ? (fault[1].trim() || 'Fault').slice(0, 500) : null,
  }
}

async function readMtconnect(m: MachineConfig): Promise<Reading> {
  const base = (m.address ?? '').replace(/\/+$/, '')
  const url = `${base}${m.device ? `/${encodeURIComponent(m.device)}` : ''}/current`
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
  if (!res.ok) throw new Error(`MTConnect agent answered ${res.status}`)
  return parseMtconnect(await res.text(), m.device)
}

// ── Fanuc FOCAS2 (bun:ffi) ───────────────────────────────────────────────────
// Functions (FOCAS2 manual): cnc_allclibhndl3, cnc_statinfo (ODBST), cnc_rdprgnum (ODBPRO), cnc_acts (ODBACT),
// cnc_rdparam 6711 (parts count, IODBPSD), cnc_freelibhndl. Structures are read with explicit offsets.
/** ODBST (9 shorts) → state. run: 0 reset, 1 stop, 2 hold, 3 start, 4 MSTR; emergency / alarm flags */
export function fanucState(st: { run: number; emergency: number; alarm: number }): MachineState {
  if (st.emergency || st.alarm) return 'ALARM'
  if (st.run === 3 || st.run === 4) return 'RUNNING'
  if (st.run === 2 || st.run === 1) return 'STOPPED'
  return 'IDLE'
}

let focas: any = null
async function loadFocas() {
  if (focas) return focas
  const { dlopen, FFIType, ptr } = await import('bun:ffi')
  const here = dirname(process.argv[1] ?? '.')
  const lib = process.env.FOCAS_LIB ?? join(here, process.platform === 'win32' ? 'Fwlib64.dll' : 'libfwlib32.so')
  if (!existsSync(lib)) throw new Error(`FOCAS library not found (${lib}) — put Fanuc's Fwlib64.dll next to the connector, or set FOCAS_LIB`)
  const { symbols } = dlopen(lib, {
    cnc_allclibhndl3: { args: [FFIType.cstring, FFIType.u16, FFIType.i32, FFIType.ptr], returns: FFIType.i16 },
    cnc_freelibhndl: { args: [FFIType.u16], returns: FFIType.i16 },
    cnc_statinfo: { args: [FFIType.u16, FFIType.ptr], returns: FFIType.i16 },
    cnc_rdprgnum: { args: [FFIType.u16, FFIType.ptr], returns: FFIType.i16 },
    cnc_acts: { args: [FFIType.u16, FFIType.ptr], returns: FFIType.i16 },
    cnc_rdparam: { args: [FFIType.u16, FFIType.i16, FFIType.i16, FFIType.i16, FFIType.ptr], returns: FFIType.i16 },
  })
  focas = { symbols, ptr }
  return focas
}

async function readFanuc(m: MachineConfig): Promise<Reading> {
  const { symbols, ptr } = await loadFocas()
  const handle = new Uint16Array(1)
  const ip = Buffer.from(`${m.address}\0`)
  const rc = symbols.cnc_allclibhndl3(ptr(ip), m.port ?? 8193, 5, ptr(handle))
  if (rc !== 0) throw new Error(`FOCAS connect to ${m.address}:${m.port ?? 8193} failed (code ${rc}) — check IP, port and that FOCAS is enabled on the control`)
  const h = handle[0]
  try {
    const st = new DataView(new ArrayBuffer(18))
    if (symbols.cnc_statinfo(h, ptr(st)) !== 0) throw new Error('cnc_statinfo failed')
    const run = st.getInt16(6, true), emergency = st.getInt16(12, true), alarm = st.getInt16(14, true)   // ODBST offsets
    const pro = new DataView(new ArrayBuffer(12))
    const program = symbols.cnc_rdprgnum(h, ptr(pro)) === 0 ? `O${pro.getInt32(4, true)}` : null
    const act = new DataView(new ArrayBuffer(8))
    const spindleRpm = symbols.cnc_acts(h, ptr(act)) === 0 ? act.getInt32(4, true) : null
    const prm = new DataView(new ArrayBuffer(8))
    const partCount = symbols.cnc_rdparam(h, 6711, 0, 8, ptr(prm)) === 0 ? prm.getInt32(4, true) : null
    const state = fanucState({ run, emergency, alarm })
    return { at: new Date().toISOString(), state, program, partCount, spindleRpm, alarm: state === 'ALARM' ? (emergency ? 'Emergency stop' : 'Alarm on the control') : null }
  } finally {
    symbols.cnc_freelibhndl(h)
  }
}

// ── Simulator ────────────────────────────────────────────────────────────────
const sim = new Map<string, { parts: number; phase: number }>()
export function readSimulator(m: MachineConfig, tick = Date.now()): Reading {
  const s = sim.get(m.key) ?? { parts: 0, phase: 0 }
  // 2 min cycle: 90 s running (a part at the end), 25 s idle, 5 s stopped; an alarm now and then
  const sec = Math.floor(tick / 1000) % 120
  const state: MachineState = sec < 90 ? 'RUNNING' : sec < 115 ? 'IDLE' : 'STOPPED'
  if (sec >= 90 && s.phase < 90) s.parts++
  s.phase = sec
  sim.set(m.key, s)
  return { at: new Date(tick).toISOString(), state, program: 'O1234', partCount: s.parts, spindleRpm: state === 'RUNNING' ? 2400 : 0, feedOverride: 100, alarm: null }
}

export async function readMachine(m: MachineConfig): Promise<Reading> {
  try {
    if (m.source === 'simulator') return readSimulator(m)
    if (m.source === 'mtconnect') return await readMtconnect(m)
    if (m.source === 'fanuc') return await readFanuc(m)
    throw new Error(`Unknown source ${m.source}`)
  } catch (err) {
    log(`${m.name}: ${(err as Error).message}`)
    return { at: new Date().toISOString(), state: 'OFFLINE', alarm: null }
  }
}

// ── Sending, with a buffer for when SpindleIQ cannot be reached ─────────────
const here = typeof import.meta.dir === 'string' ? import.meta.dir : '.'
const BUFFER = join(here, 'buffer.json')
const MAX_BUFFER = 20_000
type Buffered = Record<string, Reading[]>             // per machine key
const loadBuffer = (): Buffered => { try { return existsSync(BUFFER) ? JSON.parse(readFileSync(BUFFER, 'utf8')) : {} } catch { return {} } }
const saveBuffer = (b: Buffered) => { try { writeFileSync(BUFFER, JSON.stringify(b)) } catch (err) { log(`buffer not saved: ${(err as Error).message}`) } }
function log(msg: string) { console.log(`${new Date().toISOString()}  ${msg}`) }

/** The company's address: https://<company>.<host>, or the main address with the X-Tenant header */
const endpoint = (cfg: Config, path: string) => `${cfg.server.replace(/\/+$/, '')}/api/v1/connector${path}`

async function post(cfg: Config, key: string, readings: Reading[]) {
  const res = await fetch(endpoint(cfg, '/report'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, 'X-Tenant': cfg.company },
    body: JSON.stringify({ connectorVersion: VERSION, readings }),
    signal: AbortSignal.timeout(10_000),
  })
  if (res.status === 401) throw Object.assign(new Error('key refused — make a new key for this machine in SpindleIQ'), { fatal: true })
  if (!res.ok) throw new Error(`SpindleIQ answered ${res.status}`)
}

export async function runOnce(cfg: Config, buffer: Buffered) {
  for (const m of cfg.machines) {
    const reading = await readMachine(m)
    const queue = (buffer[m.key] ??= [])
    queue.push(reading)
    if (queue.length > MAX_BUFFER) queue.splice(0, queue.length - MAX_BUFFER)
    try {
      while (queue.length) {
        const batch = queue.slice(0, 500)
        await post(cfg, m.key, batch)
        queue.splice(0, batch.length)
      }
    } catch (err) {
      log(`${m.name}: not sent (${(err as Error).message}) — ${queue.length} reading(s) kept`)
      if ((err as { fatal?: boolean }).fatal) queue.length = 0
    }
  }
  saveBuffer(buffer)
}

async function testConfig(cfg: Config) {
  let ok = true
  for (const m of cfg.machines) {
    const r = await fetch(endpoint(cfg, '/ping'), { headers: { Authorization: `Bearer ${m.key}`, 'X-Tenant': cfg.company } }).catch(e => e as Error)
    if (r instanceof Error) { ok = false; log(`${m.name}: cannot reach ${cfg.server} (${r.message})`); continue }
    const body = await r.json().catch(() => null) as { data?: { machine?: { code: string; name: string } }; message?: string } | null
    if (!r.ok) { ok = false; log(`${m.name}: key refused (${body?.message ?? r.status})`); continue }
    const reading = await readMachine(m)
    log(`${m.name}: key OK for ${body?.data?.machine?.code} ${body?.data?.machine?.name} · reads ${reading.state}${reading.partCount != null ? `, parts ${reading.partCount}` : ''}${reading.program ? `, ${reading.program}` : ''}`)
    if (reading.state === 'OFFLINE') ok = false
  }
  log(ok ? 'All machines OK.' : 'Some machines need attention (see above).')
  return ok
}

if (import.meta.main) {
  const cfgPath = process.argv.find(a => a.endsWith('.json')) ?? join(here, 'config.json')
  if (!existsSync(cfgPath)) { console.error(`No ${cfgPath} — copy config.example.json to config.json and fill it in.`); process.exit(1) }
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as Config
  if (!cfg.server || !cfg.company || !cfg.machines?.length) { console.error('config.json needs server, company and at least one machine'); process.exit(1) }
  if (process.argv.includes('--test')) {
    process.exit((await testConfig(cfg)) ? 0 : 2)
  }
  log(`SpindleIQ Connector ${VERSION} · ${cfg.machines.length} machine(s) · every ${cfg.pollSeconds ?? 5} s → ${cfg.server}`)
  const buffer = loadBuffer()
  for (;;) {
    const started = Date.now()
    await runOnce(cfg, buffer)
    await Bun.sleep(Math.max(500, (cfg.pollSeconds ?? 5) * 1000 - (Date.now() - started)))
  }
}
