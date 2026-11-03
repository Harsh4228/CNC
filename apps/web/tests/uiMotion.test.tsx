import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../src/components/ui/tabs'
import { Button } from '../src/components/ui/button'
import { PageWrapper } from '../src/components/shared/PageWrapper'
import { StatusBadge } from '../src/components/shared/StatusBadge'

describe('UI motion', () => {
  test('page transitions leave the content mounted without an exit wait or fixed overlay', () => {
    const markup = renderToStaticMarkup(<PageWrapper><input defaultValue="Unsaved draft" /></PageWrapper>)
    expect(markup).toContain('app-page-enter')
    expect(markup).toContain('value="Unsaved draft"')
    expect(markup).not.toContain('opacity:0')
    expect(markup).not.toContain('position:fixed')
  })

  test('internal tab animation preserves Radix selection and panel semantics', () => {
    const markup = renderToStaticMarkup(
      <Tabs defaultValue="details">
        <TabsList><TabsTrigger value="details">Details</TabsTrigger><TabsTrigger value="history">History</TabsTrigger></TabsList>
        <TabsContent value="details">Current details</TabsContent>
        <TabsContent value="history">Past changes</TabsContent>
      </Tabs>,
    )
    expect(markup).toContain('role="tablist"')
    expect(markup).toContain('aria-selected="true"')
    expect(markup).toContain('role="tabpanel"')
    expect(markup).toContain('app-panel-enter')
    expect(markup).toContain('Current details')
    expect(markup).not.toContain('Past changes')
    expect(markup).toContain('motion-reduce:transition-none')
  })

  test('action transitions honor disabled state and reduced motion', () => {
    const markup = renderToStaticMarkup(<Button disabled>Saving...</Button>)
    expect(markup).toContain('disabled=""')
    expect(markup).toContain('duration-200')
    expect(markup).toContain('motion-reduce:transition-none')
    expect(markup).toContain('motion-reduce:transform-none')
  })

  test('status updates animate only their label and retain the correct status text', () => {
    const markup = renderToStaticMarkup(<StatusBadge status="IN_PROGRESS" />)
    expect(markup).toContain('app-state-enter')
    expect(markup).toContain('In Progress')
    expect(markup).toContain('motion-reduce:transition-none')
  })
})
