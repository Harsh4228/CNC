import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { EmptyState } from '../src/components/shared/EmptyState'
import { SectionCard } from '../src/components/shared/SectionCard'
import { StatTile } from '../src/components/shared/StatTile'
import { Stepper } from '../src/components/shared/Stepper'

describe('shared foundation components', () => {
  test('EmptyState shows title, sentence and its one action', () => {
    const html = renderToStaticMarkup(<EmptyState title="No jobs" description="Create one." action={<button>Add</button>} />)
    expect(html).toContain('No jobs')
    expect(html).toContain('Create one.')
    expect(html).toContain('<button>Add</button>')
  })
  test('SectionCard truncates the title and keeps actions', () => {
    const html = renderToStaticMarkup(<SectionCard title="Machines" actions={<a>All</a>}>body</SectionCard>)
    expect(html).toContain('truncate')
    expect(html).toContain('body')
    expect(html).toContain('<a>All</a>')
  })
  test('StatTile shows value and unit', () => {
    const html = renderToStaticMarkup(<StatTile label="Left" value={12} unit="pcs" tone="danger" />)
    expect(html).toContain('12')
    expect(html).toContain('pcs')
  })
  test('Stepper marks one current step and ticks earlier ones', () => {
    const html = renderToStaticMarkup(<Stepper steps={[{ key: 'a', label: 'One' }, { key: 'b', label: 'Two' }, { key: 'c', label: 'Three' }]} current="b" />)
    expect(html.match(/aria-current="step"/g)?.length).toBe(1)
    expect(html).toContain('One')
  })
})
