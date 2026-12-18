import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { StepBar } from '../src/pages/cam/CamUi'

describe('CAM step bar', () => {
  test('lists the five steps in working order and marks only the current one', () => {
    const html = renderToStaticMarkup(<StepBar step="operations" onStep={() => {}} badges={{ code: 2 }} />)
    const labels = ['Model', 'Setup', 'Operations', 'Code', 'Check'].map(l => html.indexOf(l))
    expect(labels.every((v, i) => v >= 0 && (i === 0 || v > labels[i - 1]))).toBe(true)
    expect(html.match(/aria-current="step"/g)?.length).toBe(1)
    expect(html).toContain('>2<')
  })
})
