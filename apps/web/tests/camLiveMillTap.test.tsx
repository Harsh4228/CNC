import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { LiveMillTap } from '../src/pages/cam/LiveMillTap'
import { DEFAULT_CAM_SETTINGS } from '../src/lib/camSettings'

const noop = () => {}
const d = DEFAULT_CAM_SETTINGS.lathe
describe('lathe live tooling: flats, slots and tapping', () => {
  test('both start switched off and show only their switch', () => {
    const html = renderToStaticMarkup(<LiveMillTap mill={d.liveMill} tap={d.liveTap} onMill={noop} onTap={noop} />)
    expect(html).toContain('Live tool flats and slots')
    expect(html).toContain('Live tool tapping')
    expect(html).not.toContain('End mill diameter')
    expect(html).not.toContain('Cancel the cycle')
  })
  test('switched on, they ask for the machine words and add no default for them', () => {
    expect(d.liveTap.cycleAxial).toBe('')
    expect(d.liveTap.cancel).toBe('')
    expect(d.liveTap.spindleTap).toBe('')
    const html = renderToStaticMarkup(<LiveMillTap mill={{ ...d.liveMill, on: true, items: [{ kind: 'SLOT', end: 'A', c: 90, z1: 5, z2: 30, floor: 10, width: 8 }] }}
      tap={{ ...d.liveTap, on: true, items: [{ face: 'RADIAL', end: 'A', c: 0, radius: 0, z: 20, dia: 6, pitch: 1, depth: 9 }] }} onMill={noop} onTap={noop} />)
    for (const label of ['End mill diameter', 'Slot width', 'Cancel the cycle', 'End face cycle line', 'Outside cycle line', 'From the face (mm)', 'Add a flat or slot', 'Add a tapped hole']) expect(html).toContain(label)
    expect(html).not.toContain('Distance from axis')
  })
})
