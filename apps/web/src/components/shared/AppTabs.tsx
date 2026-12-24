// Tabs inside the app, like a browser's: each tab keeps its own page alive (unsaved edits, scroll, open sections), so
// opening another screen never loses the work on this one. A menu item opens its own tab (or switches to the tab
// already on that screen); Ctrl / ⌘ / middle-click any link → a new tab; "+" opens one; a click on a tab switches; × (or a middle-click on it) closes it; "Close all" closes every tab. The tabs of this browser tab
// are kept for a reload (sessionStorage) — the pages themselves start fresh then.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useRoutes, type Location } from 'react-router-dom'
import { Plus, X, History, Trash2, XSquare } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { appRoutes } from '@/router/appRoutes'
import { PageWrapper } from './PageWrapper'
import { navPages } from './Sidebar'
import { cn } from '@/lib/utils'
import { TabActiveContext, pageTitle, tabNavigation } from './tabsCore'

const KEY = 'app-tabs'
const CLOSED_KEY = 'app-tabs-closed'
const MAX_TABS = 10
const HOME = '/dashboard'

interface TabLoc { pathname: string; search: string; hash: string }
interface Tab { id: string; loc: TabLoc; title: string; scrollY?: number }

const newId = () => Math.random().toString(36).slice(2, 10)
const pick = (l: Pick<Location, 'pathname' | 'search' | 'hash'>): TabLoc => ({ pathname: l.pathname, search: l.search, hash: l.hash })
const href = (l: TabLoc) => `${l.pathname}${l.search}${l.hash}`

/** A name for the tab before the page has a heading: the menu's name of the screen */
const fallbackTitle = (path: string) => {
  const pages = navPages()
  const best = pages.filter((p) => path === p.href || path.startsWith(`${p.href}/`)).sort((a, b) => b.href.length - a.href.length)[0]
  const parts = path.split('/').filter((part) => part && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(part))
  return best?.label ?? (parts.pop() ?? 'Home').replace(/-/g, ' ')
}

const load = (): { tabs: Tab[]; active: string } | null => {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { tabs: Tab[]; active: string } | null
    return v?.tabs?.length ? v : null
  } catch { return null }
}

/** One tab's page: the app's routes rendered for the tab's own address */
function TabPane({ tab, active, live, onTitle }: { tab: Tab; active: boolean; live: Location; onTitle: (id: string, title: string) => void }) {
  // The tab on screen follows the browser's address (with its state); the others keep theirs
  const location = active ? live : ({ ...tab.loc, state: null, key: tab.id } as Location)
  const element = useRoutes(appRoutes, location)
  const ref = useRef<HTMLDivElement>(null)
  // The address the saved tab name belongs to (restored after a reload); cleared once the page shows its heading
  const savedFor = useRef<string | null>(tab.title ? `${tab.loc.pathname}${tab.loc.search}` : null)
  // Headings can arrive after a network request or change while the page remains open.
  useEffect(() => {
    const pane = ref.current
    if (!pane) return
    let lastTitle = ''
    const updateTitle = () => {
      // While the page is still loading (no heading yet): the name it had before a reload (same address), else the
      // menu's name of the screen — so an item tab does not flash "Items" before the item has loaded
      const found = pageTitle(pane)
      const sameAsSaved = `${tab.loc.pathname}${tab.loc.search}` === savedFor.current
      if (found) savedFor.current = null
      const title = found || (sameAsSaved && tab.title) || fallbackTitle(tab.loc.pathname)
      if (title !== lastTitle) {
        lastTitle = title
        onTitle(tab.id, title)
      }
    }
    updateTitle()
    const observer = new MutationObserver(updateTitle)
    // data-tab-title can change without its children changing (the record finished loading)
    observer.observe(pane, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['data-tab-title'] })
    return () => observer.disconnect()
  }, [tab.id, tab.loc.pathname, tab.loc.search]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <TabActiveContext.Provider value={active}>
      <div ref={ref} hidden={!active}>
        <PageWrapper key={location.pathname}>{element}</PageWrapper>
      </div>
    </TabActiveContext.Provider>
  )
}

export function AppTabsHost() {
  const location = useLocation()
  const navigate = useNavigate()
  const [state, setState] = useState<{ tabs: Tab[]; active: string }>(() => {
    const saved = load()
    if (saved) {
      // The address in the browser wins for the tab on screen (a link opened, a reload on another page)
      return { ...saved, tabs: saved.tabs.map((t) => (t.id === saved.active ? { ...t, loc: pick(location) } : t)) }
    }
    const id = newId()
    return { tabs: [{ id, loc: pick(location), title: '' }], active: id }
  })
  const activeRef = useRef(state.active)
  // Tabs come back after a reload without their pages: a restored tab loads its page (and its data) only when it is
  // first opened, so starting the app does not fetch every open tab at once. Once opened, a tab stays alive.
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set([state.active]))
  useEffect(() => { setOpened((o) => (o.has(state.active) ? o : new Set(o).add(state.active))) }, [state.active])
  activeRef.current = state.active
  const openNext = useRef(false)
  // Tabs closed lately (newest first): reopen from the clock button or Ctrl + Shift + T
  const [closed, setClosed] = useState<Tab[]>(() => { try { return JSON.parse(sessionStorage.getItem(CLOSED_KEY) ?? '[]') as Tab[] } catch { return [] } })
  useEffect(() => { try { sessionStorage.setItem(CLOSED_KEY, JSON.stringify(closed)) } catch { /* private mode */ } }, [closed])

  // Every navigation: into a new tab when one was asked for, else the tab on screen moves along
  useEffect(() => {
    const loc = pick(location)
    if (openNext.current) {
      openNext.current = false
      const id = newId()
      activeRef.current = id
      setState((s) => {
        const tabs = [...s.tabs, { id, loc, title: '' }]
        return { tabs: tabs.length > MAX_TABS ? tabs.slice(tabs.length - MAX_TABS) : tabs, active: id }
      })
      return
    }
    setState((s) => ({ ...s, tabs: s.tabs.map((t) => (t.id === activeRef.current ? { ...t, loc } : t)) }))
  }, [location.key]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    try { sessionStorage.setItem(KEY, JSON.stringify(state)) } catch { /* private mode */ }
  }, [state])

  const go = (to: string) => {
    tabNavigation.on = true
    navigate(to)
    window.setTimeout(() => { tabNavigation.on = false }, 0)
  }
  const rememberScroll = () => setState((s) => ({ ...s, tabs: s.tabs.map((t) => (t.id === s.active ? { ...t, scrollY: window.scrollY } : t)) }))

  const open = (to: string) => {
    rememberScroll()
    openNext.current = true
    go(to)
    window.scrollTo(0, 0)
  }
  // A menu item: the tab already showing that screen, else a new tab — the page you were on stays in its tab
  const openFromMenu = (to: string) => {
    const path = to.split(/[?#]/)[0]
    const there = state.tabs.find((t) => t.loc.pathname === path)
    if (there) { if (there.id !== state.active) switchTo(there.id); else go(to); return }
    // The tab on screen is still on the start page (nothing done there yet): use it
    const cur = state.tabs.find((t) => t.id === state.active)
    if (cur && (cur.loc.pathname === HOME || cur.loc.pathname === '/')) { go(to); return }
    open(to)
  }
  const reopen = (t: Tab) => {
    setClosed((c) => c.filter((x) => x.id !== t.id))
    open(href(t.loc))
  }
  const openRef = useRef(open)
  openRef.current = open
  const menuRef = useRef(openFromMenu)
  menuRef.current = openFromMenu
  const reopenRef = useRef(() => { if (closed[0]) reopen(closed[0]) })
  reopenRef.current = () => { if (closed[0]) reopen(closed[0]) }

  // Ctrl / ⌘ + click or a middle-click on any link of the app (menu, tables, cards…) → a new tab here, not in the browser
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.shiftKey || e.altKey || e.button === 2) return
      const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return
      const url = new URL(a.href, window.location.href)
      if (url.origin !== window.location.origin) return
      const to = `${url.pathname}${url.search}${url.hash}`
      const newTab = e.ctrlKey || e.metaKey || e.button === 1
      const fromMenu = !!a.closest('[data-app-menu]')
      if (!newTab && !fromMenu) return  // a link inside a page: same tab, as before
      e.preventDefault()
      e.stopPropagation()
      if (newTab) openRef.current(to)
      else menuRef.current(to)
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 't') { e.preventDefault(); reopenRef.current() }
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('click', onClick, true)
    document.addEventListener('auxclick', onClick, true)
    return () => { document.removeEventListener('click', onClick, true); document.removeEventListener('auxclick', onClick, true); window.removeEventListener('keydown', onKey) }
  }, [])

  const switchTo = (id: string) => {
    if (id === state.active) return
    const t = state.tabs.find((x) => x.id === id)
    if (!t) return
    rememberScroll()
    activeRef.current = id
    setState((s) => ({ ...s, active: id }))
    go(href(t.loc))
    window.requestAnimationFrame(() => window.scrollTo(0, t.scrollY ?? 0))
  }

  const close = (id: string) => {
    const i = state.tabs.findIndex((t) => t.id === id)
    if (i < 0 || state.tabs.length === 1) return
    const rest = state.tabs.filter((t) => t.id !== id)
    const gone = state.tabs[i]
    setClosed((c) => [gone, ...c.filter((x) => href(x.loc) !== href(gone.loc))].slice(0, 15))
    if (id !== state.active) { setState((s) => ({ ...s, tabs: rest })); return }
    const next = rest[Math.min(i, rest.length - 1)]
    activeRef.current = next.id
    setState({ tabs: rest, active: next.id })
    go(href(next.loc))
    window.requestAnimationFrame(() => window.scrollTo(0, next.scrollY ?? 0))
  }

  // Close every tab: they go to "Closed tabs" (reopen from there), and one tab on the start page is left
  const closeAll = () => {
    if (state.tabs.length < 2 && state.tabs[0]?.loc.pathname === HOME) return
    const gone = [...state.tabs].reverse().filter((t) => t.loc.pathname !== HOME && t.loc.pathname !== '/')
    setClosed((c) => [...gone, ...c.filter((x) => !gone.some((g) => href(g.loc) === href(x.loc)))].slice(0, 15))
    const id = newId()
    activeRef.current = id
    setState({ tabs: [{ id, loc: { pathname: HOME, search: '', hash: '' }, title: '' }], active: id })
    go(HOME)
    window.scrollTo(0, 0)
  }
  // Its height as --app-tabs-h: a page's sticky header (DetailHeader) stays fixed just below the strip
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = bar.current
    if (!el) return
    const set = () => document.documentElement.style.setProperty('--app-tabs-h', `${el.offsetHeight}px`)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => { ro.disconnect(); document.documentElement.style.removeProperty('--app-tabs-h') }
  }, [])

  const setTitle = (id: string, title: string) =>
    setState((s) => (s.tabs.find((t) => t.id === id)?.title === title ? s : { ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, title } : t)) }))

  // The white "selected" card slides to the tab on screen — the same motion as the in-page tabs (ui/tabs)
  const trackRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const track = trackRef.current, indicator = indicatorRef.current
    if (!track || !indicator) return
    const place = () => {
      const tab = track.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      if (!tab) { indicator.hidden = true; return }
      indicator.hidden = false
      indicator.style.width = `${tab.offsetWidth}px`
      indicator.style.height = `${tab.offsetHeight}px`
      indicator.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`
      tab.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    place()
    const frame = requestAnimationFrame(() => { indicator.dataset.animate = 'true' })
    const resize = new ResizeObserver(place)
    resize.observe(track)
    track.querySelectorAll('[role="tab"]').forEach((tab) => resize.observe(tab))
    return () => { cancelAnimationFrame(frame); resize.disconnect() }
  }, [state.active, state.tabs])

  return (
    <>
      {/* Tab bar */}
      <div ref={bar} className="no-print sticky top-16 z-[9] -mx-4 -mt-4 mb-3 flex items-center gap-2 border-b bg-card/95 px-3 py-1.5 backdrop-blur md:-mx-6 md:-mt-6">
        {/* Gray track with the open pages; the selected one is a white card that slides */}
        <div ref={trackRef} role="tablist" aria-label="Open pages"
          className="relative flex min-w-0 items-center gap-0.5 overflow-x-auto overflow-y-hidden overscroll-x-contain rounded-lg bg-muted p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <span ref={indicatorRef} aria-hidden="true" hidden
          className="pointer-events-none absolute left-0 top-0 rounded-md bg-background shadow-[0_1px_2px_hsl(var(--foreground)/0.08),0_1px_6px_hsl(var(--foreground)/0.06)] ring-1 ring-border/70 data-[animate=true]:transition-[transform,width,height] data-[animate=true]:duration-200 data-[animate=true]:ease-out motion-reduce:!transition-none" />
        {state.tabs.map((t) => {
          const on = t.id === state.active
          return (
            <div key={t.id} role="tab" aria-selected={on} tabIndex={0}
              onClick={() => switchTo(t.id)}
              onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); close(t.id) } }}
              onKeyDown={(e) => { if (e.key === 'Enter') switchTo(t.id) }}
              title={t.title || fallbackTitle(t.loc.pathname)}
              className={cn('group relative z-[1] flex h-7 min-w-[6.5rem] max-w-[13rem] shrink-0 cursor-pointer items-center gap-1.5 rounded-md pl-3 pr-1.5 text-xs font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
                on ? 'text-foreground' : 'text-foreground/80 hover:bg-background/50 hover:text-foreground')}>
              <span className="min-w-0 flex-1 truncate">{t.title || fallbackTitle(t.loc.pathname)}</span>
              {state.tabs.length > 1 && (
                <button type="button" aria-label="Close tab" onClick={(e) => { e.stopPropagation(); close(t.id) }}
                  className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition-opacity hover:bg-muted', !on && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}>
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          )
        })}
        </div>
        <button type="button" aria-label="New tab" title="New tab — every menu item opens in its own tab; Ctrl + click a link opens it in a new tab" onClick={() => open(HOME)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
          <Plus className="h-4 w-4" />
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-1">
        {state.tabs.length > 1 && (
          <button type="button" aria-label="Close all tabs" title="Close all tabs (they stay under Closed tabs to reopen)" onClick={closeAll}
            className="flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
            <XSquare className="h-4 w-4" /><span className="hidden sm:inline">Close all</span>
          </button>
        )}
        {closed.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label="Recently closed tabs" title="Recently closed tabs (Ctrl + Shift + T reopens the last)"
                className="flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
                <History className="h-4 w-4" /><span className="hidden sm:inline">Closed tabs</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel className="text-xs">Recently closed — click to reopen</DropdownMenuLabel>
              {closed.map((t) => (
                <DropdownMenuItem key={t.id} onClick={() => reopen(t)} className="flex min-w-0 flex-col items-start gap-0">
                  <span className="block w-full truncate text-sm">{t.title || fallbackTitle(t.loc.pathname)}</span>
                  <span className="block w-full truncate font-mono text-2xs text-muted-foreground" title={t.loc.pathname}>{t.loc.pathname}</span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              {/* Empties only this list; the open tabs stay as they are */}
              <DropdownMenuItem onClick={() => setClosed([])} className="text-sm text-muted-foreground">
                <Trash2 className="mr-2 h-4 w-4" />Clear list
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        </div>
      </div>

      {state.tabs.filter((t) => t.id === state.active || opened.has(t.id)).map((t) => (
        <TabPane key={t.id} tab={t} active={t.id === state.active} live={location} onTitle={setTitle} />
      ))}
    </>
  )
}
