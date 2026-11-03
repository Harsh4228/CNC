import { Children } from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Modal } from '../src/components/shared/Modal'
import { Dialog, DialogFooter, DialogHeader } from '../src/components/ui/dialog'

describe('desktop modal layout', () => {
  test('uses compact prompts and progressively wider desktop workspaces', () => {
    const sizes = {
      sm: 'max-w-md',
      md: 'md:max-w-screen-sm',
      lg: 'md:max-w-4xl',
      xl: 'md:max-w-6xl',
      '2xl': 'md:max-w-[1400px]',
    } as const
    for (const size of Object.keys(sizes) as Array<keyof typeof sizes>) {
      const modal = Modal({ open: true, onOpenChange: () => {}, title: 'Details', size, children: 'Content' })
      expect(modal.props.children.props.className).toContain(sizes[size])
      expect(modal.props.children.props.className).toContain('md:overflow-hidden')
    }
  })

  test('keeps content in a shrinkable scrolling body instead of scrolling the desktop dialog', () => {
    const modal = Modal({
      open: true, onOpenChange: () => {}, title: 'Edit record',
      children: <input defaultValue="Unsaved draft" />, footer: <button>Save</button>,
    })
    const content = modal.props.children
    expect(content.props.className).toContain('md:flex-col')
    const markup = renderToStaticMarkup(<Dialog>{content.props.children}</Dialog>)
    expect(markup).toContain('min-h-0 min-w-0')
    expect(markup).toContain('overflow-auto overscroll-contain')
    expect(markup).toContain('md:max-h-none md:flex-1')
    expect(markup).toContain('value="Unsaved draft"')
    expect(markup).toContain('border-t pt-4')
    expect(markup).toContain('Save')
  })

  test('does not add an empty footer to read-only dialogs', () => {
    const modal = Modal({ open: true, onOpenChange: () => {}, title: 'History', children: 'No history' })
    const children = Children.toArray(modal.props.children.props.children)
    expect(children).toHaveLength(2)
  })

  test('reserves close-button space and wraps desktop footer actions', () => {
    const header = renderToStaticMarkup(<DialogHeader>Long dialog title</DialogHeader>)
    const footer = renderToStaticMarkup(<DialogFooter><button>Cancel</button><button>Save</button></DialogFooter>)
    expect(header).toContain('break-words pr-8')
    expect(header).toContain('shrink-0')
    expect(footer).toContain('shrink-0')
    expect(footer).toContain('sm:flex-wrap')
    expect(footer).toContain('gap-2')
  })
})
