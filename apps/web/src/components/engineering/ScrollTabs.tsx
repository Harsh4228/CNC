/**
 * A tab bar that never widens the page: it scrolls sideways inside itself and shows a soft fade on the side
 * that still hides tabs. The active tab is scrolled into view. `secondary` makes a lighter bar for sub-tabs.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { TabsList } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { fadeEdges } from './scrollFade'

export function ScrollTabs({ children, secondary = false, className }: { children: ReactNode; secondary?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })

  const measure = useCallback(() => {
    const el = box.current
    if (el) setEdges(fadeEdges(el.scrollLeft, el.clientWidth, el.scrollWidth))
  }, [])

  useEffect(() => {
    const el = box.current
    if (!el) return
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    // The tab chosen is brought into view
    const mo = new MutationObserver(() => {
      el.querySelector('[data-state="active"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      measure()
    })
    mo.observe(el, { attributes: true, subtree: true, attributeFilter: ['data-state'] })
    return () => { ro.disconnect(); mo.disconnect() }
  }, [measure])

  return (
    <div className={cn('relative mb-4 max-w-full', className)}>
      <div ref={box} onScroll={measure} className="max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <TabsList className={cn(
          'h-auto w-max min-w-full overflow-visible',
          secondary && 'h-9 gap-0.5 bg-transparent p-0 [&>button]:rounded-md [&>button]:px-2.5 [&>button]:py-1 [&>button]:text-xs [&>button[data-state=active]]:bg-muted [&>button[data-state=active]]:shadow-none',
        )}>{children}</TabsList>
      </div>
      {edges.left && <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-6 rounded-l-md bg-gradient-to-r from-background to-transparent" />}
      {edges.right && <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-6 rounded-r-md bg-gradient-to-l from-background to-transparent" />}
    </div>
  )
}
