import * as React from 'react'
import * as TabsPrimitive from '@radix-ui/react-tabs'
import { cn } from '@/lib/utils'

const Tabs = TabsPrimitive.Root

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, children, ...props }, ref) => {
  const listRef = React.useRef<React.ElementRef<typeof TabsPrimitive.List>>(null)
  React.useImperativeHandle(ref, () => listRef.current!)

  React.useLayoutEffect(() => {
    const list = listRef.current
    const indicator = list?.querySelector<HTMLElement>('[data-tab-indicator]')
    if (!list || !indicator) return

    const update = () => {
      const active = list.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
      if (!active) {
        indicator.hidden = true
        list.removeAttribute('data-tabs-indicator-ready')
        return
      }
      const bounds = list.getBoundingClientRect()
      const tab = active.getBoundingClientRect()
      indicator.style.width = `${tab.width}px`
      indicator.style.height = `${tab.height}px`
      indicator.style.transform = `translate(${tab.left - bounds.left + list.scrollLeft - list.clientLeft}px, ${tab.top - bounds.top + list.scrollTop - list.clientTop}px)`
      indicator.hidden = false
      list.setAttribute('data-tabs-indicator-ready', '')
    }

    update()
    const frame = requestAnimationFrame(() => { indicator.dataset.animate = 'true' })
    const resize = new ResizeObserver(update)
    const observeSize = () => {
      resize.disconnect()
      resize.observe(list)
      list.querySelectorAll<HTMLElement>('[role="tab"]').forEach(tab => resize.observe(tab))
    }
    observeSize()
    const mutations = new MutationObserver(records => {
      if (records.some(record => record.type === 'childList')) observeSize()
      update()
    })
    mutations.observe(list, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] })
    return () => { cancelAnimationFrame(frame); resize.disconnect(); mutations.disconnect() }
  }, [])

  return (
    <TabsPrimitive.List
      ref={listRef}
      className={cn(
        // Narrow screens: the tabs scroll sideways inside the bar instead of widening the page
        'relative inline-flex h-10 min-w-0 max-w-full items-center justify-start overflow-x-auto overflow-y-hidden overscroll-x-contain rounded-md bg-muted p-1 text-foreground/80 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        className
      )}
      {...props}
    >
      {props.asChild ? children : <>
        <span data-tab-indicator aria-hidden="true" hidden className="pointer-events-none absolute left-0 top-0 rounded-sm bg-background shadow-sm data-[animate=true]:transition-[transform,width,height] data-[animate=true]:duration-200 data-[animate=true]:ease-out motion-reduce:!transition-none" />
        {children}
      </>}
    </TabsPrimitive.List>
  )
})
TabsList.displayName = TabsPrimitive.List.displayName

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      'relative inline-flex max-w-[16rem] shrink-0 items-center justify-center gap-1.5 truncate whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-medium ring-offset-background transition-[background-color,color,box-shadow] duration-200 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-background hover:text-foreground data-[state=active]:text-foreground data-[state=active]:shadow-sm',
      className
    )}
    {...props}
  />
))
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn(
      'app-panel-enter min-w-0 mt-2 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
      className
    )}
    {...props}
  />
))
TabsContent.displayName = TabsPrimitive.Content.displayName

export { Tabs, TabsList, TabsTrigger, TabsContent }
