// Top bar → Search (Ctrl+K or /): one box for everything — the menu's screens and any record by its number, code or
// name (items, drawings, orders, lots, pieces, machines, people…). The server searches only what the role may open.
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Command } from 'cmdk'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Search, CornerDownLeft, Loader2 } from 'lucide-react'
import { searchApi, type SearchHit } from '@/lib/api'
import { usePermissions, useHiddenPath } from '@/hooks/usePermissions'
import { navPages } from './Sidebar'
import { Badge } from '@/components/ui/badge'

const RECENT_KEY = 'global-search-recent'
/** Screens offered as quick jumps when nothing is typed yet */
const QUICK = ['/production/work-orders', '/master/items', '/reports/final-inspection', '/reports/operator-shift', '/reports/machine-hourly', '/sales/orders', '/master/outside']

const readRecent = (): SearchHit[] => {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as SearchHit[] } catch { return [] }
}
const saveRecent = (hit: SearchHit) => {
  try {
    const next = [hit, ...readRecent().filter(h => h.href !== hit.href)].slice(0, 6)
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch { /* storage blocked: no recent list */ }
}

function useDebounced(value: string, ms: number) {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}

const isTyping = (el: EventTarget | null) => {
  const t = el as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
}

export function GlobalSearch() {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const q = useDebounced(text.trim(), 250)
  const navigate = useNavigate()
  const { canAccess } = usePermissions()
  const hiddenPath = useHiddenPath()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(o => !o) }
      else if (e.key === '/' && !isTyping(e.target)) { e.preventDefault(); setOpen(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => { if (!open) setText('') }, [open])

  const { data, isFetching, isError } = useQuery({
    queryKey: ['global-search', q],
    queryFn: ({ signal }) => searchApi.search(q, signal),
    enabled: open && q.length >= 2,
    staleTime: 30_000,
  })

  const pages = useMemo(() => navPages().filter(p => !hiddenPath(p.href) && (!p.module || canAccess(p.module))),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the menu only changes with the signed-in user
    [open])
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const pageHits = words.length
    ? pages.filter(p => words.every(w => `${p.label} ${p.group}`.toLowerCase().includes(w))).slice(0, 6)
    : []

  const groups = useMemo(() => {
    const m = new Map<string, SearchHit[]>()
    for (const h of data?.hits ?? []) m.set(h.kind, [...(m.get(h.kind) ?? []), h])
    // A kind with an exact match first, then by how many it found
    const exact = (hs: SearchHit[]) => hs.some(h => h.title.toLowerCase() === q.toLowerCase())
    return [...m.entries()].sort((a, b) => Number(exact(b[1])) - Number(exact(a[1])) || b[1].length - a[1].length)
  }, [data, q])

  const go = (href: string, hit?: SearchHit) => {
    if (hit) saveRecent(hit)
    setOpen(false)
    navigate(href)
  }
  const recent = !text.trim() ? readRecent() : []
  const waiting = q.length >= 2 && (isFetching || q !== text.trim())

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="flex h-9 w-9 items-center justify-center gap-2 rounded-md border bg-muted/40 text-sm text-muted-foreground hover:bg-muted sm:w-72 sm:justify-start sm:px-3"
        aria-label="Search everything">
        <Search className="h-4 w-4 shrink-0" />
        <span className="hidden flex-1 text-left sm:inline">Search anything…</span>
        <kbd className="hidden rounded border bg-background px-1.5 font-mono text-2xs sm:inline">Ctrl K</kbd>
      </button>

      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50" />
          <DialogPrimitive.Content aria-describedby={undefined}
            className="fixed left-1/2 top-[10vh] z-50 w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 overflow-hidden rounded-lg border bg-background shadow-2xl">
            <DialogPrimitive.Title className="sr-only">Search everything</DialogPrimitive.Title>
            <Command shouldFilter={false} loop className="flex flex-col">
              <div className="flex items-center gap-2 border-b px-4">
                <Search className="h-5 w-5 shrink-0 text-primary" />
                <Command.Input value={text} onValueChange={setText} autoFocus
                  placeholder="Search part code, batch, lot, drawing, customer, machine…"
                  className="h-14 flex-1 border-0 bg-transparent text-base shadow-none outline-none ring-0 placeholder:text-muted-foreground focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0" />
                {waiting && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              </div>
              <Command.List className="max-h-[60vh] overflow-y-auto p-2">
                {!text.trim() && (
                  <div className="space-y-2 px-2 pb-2 pt-1">
                    <p className="text-xs text-muted-foreground">
                      Type 2 letters or more — items (part / customer part code), drawings, lots, pieces, work / sales / purchase orders, machines, vendors, people and screens.
                    </p>
                    {/* Quick jumps to the screens used most */}
                    <div className="flex flex-wrap gap-1.5">
                      {pages.filter((p) => QUICK.includes(p.href)).sort((a, b) => QUICK.indexOf(a.href) - QUICK.indexOf(b.href)).map((p) => {
                        const Icon = p.icon
                        return (
                          <button key={p.href} type="button" onClick={() => go(p.href)}
                            className="inline-flex items-center gap-1.5 rounded-full border bg-muted/40 px-3 py-1 text-xs font-medium hover:bg-accent">
                            <Icon className="h-3.5 w-3.5 text-muted-foreground" />{p.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
                {recent.length > 0 && (
                  <Command.Group heading="Recent" className={GROUP}>
                    {recent.map(h => <HitRow key={`r-${h.href}`} hit={h} onPick={() => go(h.href, h)} showKind />)}
                  </Command.Group>
                )}
                {pageHits.length > 0 && (
                  <Command.Group heading="Screens" className={GROUP}>
                    {pageHits.map(p => {
                      const Icon = p.icon
                      return (
                        <Command.Item key={p.href} value={`page:${p.href}`} onSelect={() => go(p.href)} className={ITEM}>
                          <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <span className="font-medium">{p.label}</span>
                          {p.group && <span className="text-xs text-muted-foreground">{p.group}</span>}
                          <CornerDownLeft className="ml-auto hidden h-3.5 w-3.5 text-muted-foreground group-data-[selected=true]:block" />
                        </Command.Item>
                      )
                    })}
                  </Command.Group>
                )}
                {groups.map(([kind, hits]) => (
                  <Command.Group key={kind} heading={kind} className={GROUP}>
                    {hits.map(h => <HitRow key={`${kind}-${h.id}`} hit={h} onPick={() => go(h.href, h)} />)}
                  </Command.Group>
                ))}
                {q.length >= 2 && !waiting && !groups.length && !pageHits.length && (
                  <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                    {isError ? 'Search failed — try again.' : <>Nothing found for “{q}”.</>}
                  </p>
                )}
                {text.trim().length === 1 && !pageHits.length && (
                  <p className="px-3 py-6 text-center text-sm text-muted-foreground">Type one more letter…</p>
                )}
              </Command.List>
              <div className="flex items-center gap-3 border-t px-3 py-1.5 text-2xs text-muted-foreground">
                <span>↑↓ move</span><span>Enter open</span><span>Esc close</span>
                <span className="ml-auto">Ctrl K or / opens search anywhere</span>
              </div>
            </Command>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  )
}

const GROUP = '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-muted-foreground'
const ITEM = 'group flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm data-[selected=true]:bg-accent'

function HitRow({ hit, onPick, showKind }: { hit: SearchHit; onPick: () => void; showKind?: boolean }) {
  return (
    <Command.Item value={`${hit.kind}:${hit.href}`} onSelect={onPick} className={ITEM}>
      <span className="shrink-0 font-mono font-semibold">{hit.title}</span>
      {hit.subtitle && <span className="min-w-0 truncate text-xs text-muted-foreground">{hit.subtitle}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        {showKind && <span className="text-2xs text-muted-foreground">{hit.kind}</span>}
        {hit.status && <Badge variant="outline" className="text-2xs">{hit.status.replace(/_/g, ' ')}</Badge>}
        <CornerDownLeft className="hidden h-3.5 w-3.5 text-muted-foreground group-data-[selected=true]:block" />
      </span>
    </Command.Item>
  )
}
