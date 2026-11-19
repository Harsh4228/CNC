import { describe, expect, test } from 'bun:test'
import { parseMtconnect, fanucState, readSimulator } from '../spindleiq-connector'

const agent = (execution: string, extra = '') => `<?xml version="1.0"?><MTConnectStreams><Streams>
<DeviceStream name="VMC1" uuid="1"><ComponentStream component="Controller">
<Events><Availability dataItemId="avail" timestamp="t">AVAILABLE</Availability>
<Execution dataItemId="exec" timestamp="t">${execution}</Execution><Program dataItemId="pgm" timestamp="t">O1234</Program>
<PartCount dataItemId="pc" timestamp="t">57</PartCount></Events>
<Samples><RotaryVelocity dataItemId="S1speed" timestamp="t">2400.0</RotaryVelocity><PathFeedrateOverride dataItemId="fo" timestamp="t">100</PathFeedrateOverride></Samples>
<Condition>${extra}</Condition></ComponentStream></DeviceStream>
<DeviceStream name="LATHE2" uuid="2"><ComponentStream component="Controller"><Events><Execution dataItemId="e2" timestamp="t">READY</Execution></Events></ComponentStream></DeviceStream>
</Streams></MTConnectStreams>`

describe('SpindleIQ Connector', () => {
  test('MTConnect: execution, program, part count, spindle speed', () => {
    const r = parseMtconnect(agent('ACTIVE'), 'VMC1')
    expect(r).toMatchObject({ state: 'RUNNING', program: 'O1234', partCount: 57, spindleRpm: 2400, feedOverride: 100, alarm: null })
    expect(parseMtconnect(agent('READY'), 'VMC1').state).toBe('IDLE')
    expect(parseMtconnect(agent('FEED_HOLD'), 'VMC1').state).toBe('STOPPED')
  })

  test('MTConnect: a Fault condition is an alarm; the right device is read', () => {
    const r = parseMtconnect(agent('ACTIVE', '<Fault dataItemId="c" timestamp="t" nativeCode="401">SERVO ALARM 401</Fault>'), 'VMC1')
    expect(r.state).toBe('ALARM')
    expect(r.alarm).toBe('SERVO ALARM 401')
    expect(parseMtconnect(agent('ACTIVE'), 'LATHE2').state).toBe('IDLE')
  })

  test('MTConnect: unavailable data is offline / empty, not zero', () => {
    const r = parseMtconnect('<Streams><Execution>UNAVAILABLE</Execution><PartCount>UNAVAILABLE</PartCount></Streams>')
    expect(r.state).toBe('OFFLINE')
    expect(r.partCount).toBeNull()
  })

  test('Fanuc ODBST → state', () => {
    expect(fanucState({ run: 3, emergency: 0, alarm: 0 })).toBe('RUNNING')
    expect(fanucState({ run: 2, emergency: 0, alarm: 0 })).toBe('STOPPED')
    expect(fanucState({ run: 0, emergency: 0, alarm: 0 })).toBe('IDLE')
    expect(fanucState({ run: 3, emergency: 1, alarm: 0 })).toBe('ALARM')
  })

  test('simulator: runs, idles, stops and counts a part per cycle', () => {
    const m = { name: 'sim', key: 'mc_test', source: 'simulator' as const }
    const base = Date.UTC(2026, 10, 19, 8, 0, 0)            // a whole 2-minute boundary
    expect(readSimulator(m, base + 10_000).state).toBe('RUNNING')
    expect(readSimulator(m, base + 95_000).state).toBe('IDLE')
    expect(readSimulator(m, base + 95_000).partCount).toBe(1)
    expect(readSimulator(m, base + 117_000).state).toBe('STOPPED')
  })
})
