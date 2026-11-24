// Machine simulator: plays a connector, so the machine connection can be tried without a real machine
// (docs/machine-connection.md). It reports to the API exactly as a connector does.
//
//   bun run scripts/machine-simulator.ts --tenant opi --machine VMC-001 --key mc_... [options]
//
//   --url http://localhost:4000/api/v1   API address
//   --scenario cycle                     cycle: runs, makes a piece every --cycle s, a short idle now and then
//              stop                      runs a little, then stays IDLE (a stop nobody explains)
//              alarm                     runs a little, then ALARM until stopped (an alarm that raises a ticket)
//              once                      sends one report (--state, --part-count, --alarm-code, --alarm-text) and exits
//   --cycle 20                           seconds per piece in the cycle scenario
//   --heartbeat 30                       seconds between heartbeats while nothing changes
//   --part-count 0                       counter to start from
//
// Ctrl+C sends OFF and stops. The key is the one shown once on Master data → Machine → Machine connection.
const args = new Map<string, string>()
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1] ?? '')

const url = (args.get('url') ?? 'http://localhost:4000/api/v1').replace(/\/$/, '')
const tenant = args.get('tenant')
const machine = args.get('machine')
const key = args.get('key') ?? process.env.CONNECTOR_KEY
const scenario = args.get('scenario') ?? 'cycle'
const cycleS = Number(args.get('cycle') ?? 20)
const heartbeatS = Number(args.get('heartbeat') ?? 30)
let partCount = Number(args.get('part-count') ?? 0)

if (!tenant || !machine || !key) {
  console.error('Usage: bun run scripts/machine-simulator.ts --tenant <company code> --machine <machine code> --key <connector key>')
  process.exit(1)
}

type State = 'RUNNING' | 'IDLE' | 'ALARM' | 'OFF'
const send = async (state: State, extra: { spindleOn?: boolean; alarmCode?: string; alarmText?: string } = {}) => {
  const body = { state, spindleOn: extra.spindleOn ?? state === 'RUNNING', partCount, ...extra }
  try {
    const res = await fetch(`${url}/machine-connect/signals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tenant': tenant, 'X-Machine-Code': machine, 'X-Connector-Key': key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    })
    const json = await res.json().catch(() => ({})) as { message?: string; data?: { changed?: boolean } }
    const at = new Date().toLocaleTimeString()
    if (!res.ok) console.error(`${at}  ✘ ${res.status} ${json.message ?? ''}`)
    else console.log(`${at}  ${state.padEnd(7)} parts=${partCount}${extra.alarmCode ? ` alarm=${extra.alarmCode}` : ''}${json.data?.changed ? '  (change)' : ''}`)
    return res.ok
  } catch (err) {
    console.error(`${new Date().toLocaleTimeString()}  ✘ API not reachable: ${err instanceof Error ? err.message : err}`)
    return false
  }
}

const sleep = (s: number) => new Promise(r => setTimeout(r, s * 1000))
let stopping = false
process.on('SIGINT', async () => {
  if (stopping) process.exit(0)
  stopping = true
  console.log('\nStopping: reporting OFF')
  await send('OFF', { spindleOn: false })
  process.exit(0)
})

/** Stays in `state` for `seconds`, sending a heartbeat now and then (as a real connector does). */
const hold = async (state: State, seconds: number, extra: Parameters<typeof send>[1] = {}) => {
  const end = Date.now() + seconds * 1000
  await send(state, extra)
  while (!stopping && Date.now() < end) {
    await sleep(Math.min(heartbeatS, Math.max(0, (end - Date.now()) / 1000)))
    if (!stopping && Date.now() < end) await send(state, extra)
  }
}

const run = async () => {
  console.log(`Simulating ${machine} (${tenant}) → ${url}, scenario "${scenario}"`)
  if (scenario === 'once') {
    const state = (args.get('state') ?? 'RUNNING').toUpperCase() as State
    const ok = await send(state, { alarmCode: args.get('alarm-code'), alarmText: args.get('alarm-text') })
    process.exit(ok ? 0 : 1)
  }
  if (scenario === 'stop' || scenario === 'alarm') {
    for (let i = 0; i < 3 && !stopping; i++) { await hold('RUNNING', cycleS); partCount++ }
    if (scenario === 'stop') await hold('IDLE', 24 * 3600, { spindleOn: false })
    else await hold('ALARM', 24 * 3600, { spindleOn: false, alarmCode: 'EX1001', alarmText: 'Spindle overload' })
    return
  }
  // cycle: a piece every cycleS seconds; every 5th piece a short idle (loading / measuring)
  while (!stopping) {
    await hold('RUNNING', cycleS)
    partCount++
    if (partCount % 5 === 0) await hold('IDLE', Math.max(5, cycleS / 2), { spindleOn: false })
  }
}

void run()
