import { describe, expect, test } from 'bun:test'
import { changes, partsBetween, acceptedTime, keyFromHeader, newConnectorKey, hashConnectorKey, readingZ, reportBodyZ } from '../src/modules/machineConnect/machineConnect.logic'

const t0 = new Date('2026-11-19T08:00:00Z')
const at = (s: number) => new Date(t0.getTime() + s * 1000)
const now = at(3600)

describe('machine connection', () => {
  test('only changes of state / program / part count / alarm are stored, in time order', () => {
    const r = changes(null, [
      { at: at(10), state: 'RUNNING', program: 'O1234', partCount: 5 },
      { at: at(0), state: 'IDLE', program: 'O1234', partCount: 5 },          // arrives out of order
      { at: at(15), state: 'RUNNING', program: 'O1234', partCount: 5 },     // nothing new
      { at: at(20), state: 'RUNNING', program: 'O1234', partCount: 6 },     // a part made
      { at: at(25), state: 'ALARM', program: 'O1234', partCount: 6, alarm: 'SV0401 SERVO ALARM' },
    ], now)
    expect(r.map(x => [x.state, x.partCount])).toEqual([['IDLE', 5], ['RUNNING', 5], ['RUNNING', 6], ['ALARM', 6]])
  })

  test('compared with the last stored state: a repeat of it stores nothing', () => {
    expect(changes({ state: 'RUNNING', program: 'O1', partCount: 9, alarm: null }, [{ at: at(1), state: 'RUNNING', program: 'O1', partCount: 9 }], now)).toHaveLength(0)
  })

  test('reading times: future clamped to now, older than a week dropped', () => {
    expect(acceptedTime(new Date(now.getTime() + 10 * 60_000), now)?.getTime()).toBe(now.getTime())
    expect(acceptedTime(new Date(now.getTime() - 8 * 86_400_000), now)).toBeNull()
  })

  test('parts made between counter readings, also across a counter reset', () => {
    expect(partsBetween(10, 14)).toBe(4)
    expect(partsBetween(250, 3)).toBe(3)
    expect(partsBetween(null, 3)).toBe(0)
  })

  test('connector keys: only the hash is kept, the header is strict', () => {
    const { key, hash, hint } = newConnectorKey()
    expect(key.startsWith('mc_')).toBe(true)
    expect(hash).toBe(hashConnectorKey(key))
    expect(hash).not.toContain(key)
    expect(hint).toBe(key.slice(-4))
    expect(keyFromHeader(`Bearer ${key}`)).toBe(key)
    expect(keyFromHeader('Bearer eyJhbGciOi.jwt.token')).toBeNull()
    expect(keyFromHeader(undefined)).toBeNull()
  })

  test('report validation: states and sizes', () => {
    expect(readingZ.safeParse({ at: '2026-11-19T08:00:00Z', state: 'RUNNING', partCount: 12 }).success).toBe(true)
    expect(readingZ.safeParse({ at: '2026-11-19T08:00:00Z', state: 'DANCING' }).success).toBe(false)
    expect(readingZ.safeParse({ at: '2026-11-19T08:00:00Z', state: 'IDLE', sql: 'drop' }).success).toBe(false)   // strict
    expect(reportBodyZ.safeParse({ readings: [] }).success).toBe(false)
  })
})
