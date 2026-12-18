import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { BarSub } from '../src/pages/cam/BarSub'
import { DEFAULT_CAM_SETTINGS } from '../src/lib/camSettings'

const noop = () => {}
const d = DEFAULT_CAM_SETTINGS.lathe
describe('lathe bar feed and sub-spindle', () => {
  test('both start off with no machine word filled in', () => {
    expect(d.barFeed.on).toBe(false)
    expect(d.subSpindle.on).toBe(false)
    for (const k of ['feedCode', 'chuckOpen', 'chuckClose', 'grabCode'] as const) expect(d.barFeed[k]).toBe('')
    for (const k of ['syncOn', 'syncOff', 'subChuckClose', 'subChuckOpen', 'subStart', 'subStop'] as const) expect(d.subSpindle[k]).toBe('')
    const html = renderToStaticMarkup(<BarSub bar={d.barFeed} sub={d.subSpindle} partOffOn={false} onBar={noop} onSub={noop} />)
    expect(html).toContain('Bar feed')
    expect(html).not.toContain('Feeder advance')
    expect(html).not.toContain('Spindle sync on')
  })
  test('switched on they ask for the words', () => {
    const html = renderToStaticMarkup(<BarSub bar={{ ...d.barFeed, on: true }} sub={{ ...d.subSpindle, on: true }} partOffOn={false} onBar={noop} onSub={noop} />)
    for (const t of ['Feeder advance', 'Main chuck open', 'Spindle sync on', 'Sub chuck close', 'Sub-spindle start', 'switch it on above']) expect(html).toContain(t)
  })
})
