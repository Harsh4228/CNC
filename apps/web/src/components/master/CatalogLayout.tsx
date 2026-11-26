// A master catalog: searchable list of cards on the left, the selected record's form on the right.
// Used by Tools and Cutting Inserts. On a phone only one side shows at a time.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Search, type LucideIcon } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn, getFileUrl } from '@/lib/utils'

export interface CatalogEntry {
  id: string
  code: string
  name: string
  subtitle?: string | null
  badge?: string | null
  /** Upload path of the photo */
  photo?: string | null
  /** Shown when there is no photo */
  icon: LucideIcon
  inactive?: boolean
  /** Chip keys this entry belongs to */
  tags: string[]
}

export interface CatalogChip {
  key: string
  label: string
  /** Chips of one group are alternatives (any of them); different groups must all match */
  group: string
  icon?: LucideIcon
}

interface CatalogLayoutProps {
  title: string
  description: string
  breadcrumbs: { label: string; href?: string }[]
  /** The page's one "New …" button */
  action?: React.ReactNode
  /** "tool", "insert" */
  noun: string
  basePath: string
  entries: CatalogEntry[]
  chips: CatalogChip[]
  isLoading?: boolean
  error?: string
  selectedId?: string
  /** A record or a new one is open on the right */
  detailOpen: boolean
  /** Shown on the right while nothing is open */
  emptyDetail: React.ReactNode
  children?: React.ReactNode
  /** Tick boxes on the cards (permanent delete, components/shared/PermanentDelete) and its button */
  selection?: { isSelected: (id: string) => boolean; toggle: (id: string) => void; button: React.ReactNode }
}

const chipClass = (on: boolean) => cn(
  'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
  on ? 'border-primary bg-primary text-primary-foreground' : 'bg-card text-foreground hover:bg-muted',
)

export function CatalogLayout({
  title, description, breadcrumbs, action, noun, basePath, entries, chips, isLoading, error, selectedId, detailOpen, emptyDetail, children, selection,
}: CatalogLayoutProps) {
  const [search, setSearch] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const [active, setActive] = useState<string[]>([])
  const [sort, setSort] = useState<'code' | 'name'>('code')
  const searchRef = useRef<HTMLInputElement>(null)

  // "/" jumps to the search box, unless the user is typing somewhere
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return
      e.preventDefault()
      searchRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const inScope = useMemo(() => entries.filter((e) => showInactive || !e.inactive), [entries, showInactive])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    const groups = new Map<string, string[]>()
    for (const c of chips) {
      if (active.includes(c.key)) groups.set(c.group, [...(groups.get(c.group) ?? []), c.key])
    }
    return inScope
      .filter((e) => !q || [e.code, e.name, e.subtitle, e.badge].some((t) => t?.toLowerCase().includes(q)))
      .filter((e) => [...groups.values()].every((keys) => keys.some((k) => e.tags.includes(k))))
      .sort((a, b) => a[sort].localeCompare(b[sort], undefined, { numeric: true, sensitivity: 'base' }))
  }, [inScope, search, chips, active, sort])

  const counted = chips
    .map((chip) => ({ chip, count: inScope.filter((e) => e.tags.includes(chip.key)).length }))
    .filter(({ chip, count }) => count > 0 || active.includes(chip.key))

  return (
    <div className="space-y-6">
      <PageHeader title={title} description={description} breadcrumbs={breadcrumbs} actions={action} />

      <div className="grid min-w-0 grid-cols-1 items-start gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <aside className={cn('min-w-0 overflow-hidden rounded-lg border bg-card lg:sticky lg:top-4', detailOpen && 'hidden lg:block')}>
          <div className="space-y-3 border-b p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, code, make…"
                aria-label={`Search ${noun}s`}
                className="pl-8 pr-8"
              />
              <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border px-1.5 text-xs text-muted-foreground lg:block">/</kbd>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" aria-pressed={showInactive} className={chipClass(showInactive)} onClick={() => setShowInactive((v) => !v)}>
                Show inactive
              </button>
              {counted.map(({ chip, count }) => {
                const on = active.includes(chip.key)
                const Icon = chip.icon
                return (
                  <button
                    key={chip.key}
                    type="button"
                    aria-pressed={on}
                    className={chipClass(on)}
                    onClick={() => setActive((list) => (on ? list.filter((k) => k !== chip.key) : [...list, chip.key]))}
                  >
                    {Icon && <Icon className="h-3 w-3" />}{chip.label} <span className="opacity-70">{count}</span>
                  </button>
                )
              })}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{visible.length} of {inScope.length}</span>
              <Select value={sort} onValueChange={(v) => setSort(v as 'code' | 'name')}>
                <SelectTrigger className="h-8 w-32 text-xs" aria-label="Sort by"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="code">Sort: Code</SelectItem>
                  <SelectItem value="name">Sort: Name</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2 p-3 lg:max-h-[calc(100dvh-20rem)] lg:overflow-y-auto">
            {isLoading && <MachineLoader label={`Loading ${noun}s...`} />}
            {!isLoading && error && <p className="py-6 text-center text-sm text-destructive">{error}</p>}
            {!isLoading && !error && visible.length === 0 && (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {entries.length === 0 ? `No ${noun}s yet.` : `No ${noun}s match the search and filters.`}
              </p>
            )}
            {selection?.button && <div className="flex justify-end">{selection.button}</div>}
            {!isLoading && !error && visible.map((e) => selection?.button
              ? (
                <div key={e.id} className="flex items-center gap-2">
                  <input type="checkbox" className="h-4 w-4 shrink-0" aria-label={`Select ${e.code} ${e.name}`}
                    checked={selection.isSelected(e.id)} onChange={() => selection.toggle(e.id)} />
                  <div className="min-w-0 flex-1"><CatalogCard entry={e} basePath={basePath} selected={e.id === selectedId} /></div>
                </div>
              )
              : <CatalogCard key={e.id} entry={e} basePath={basePath} selected={e.id === selectedId} />)}
          </div>
        </aside>

        <div className={cn('min-w-0', !detailOpen && 'hidden lg:block')}>
          {detailOpen ? (
            <>
              <Link to={basePath} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground lg:hidden">
                <ArrowLeft className="h-4 w-4" />Back to the list
              </Link>
              {children}
            </>
          ) : (
            <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">{emptyDetail}</div>
          )}
        </div>
      </div>
    </div>
  )
}

function CatalogCard({ entry: e, basePath, selected }: { entry: CatalogEntry; basePath: string; selected: boolean }) {
  const Icon = e.icon
  const photo = getFileUrl(e.photo)
  // A picture that fails to load falls back to the icon
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <Link
      to={`${basePath}/${e.id}/edit`}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        'flex min-w-0 gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/60',
        selected && 'border-primary bg-primary/5 ring-1 ring-primary',
        e.inactive && 'opacity-60',
      )}
    >
      <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-primary/10 text-primary">
        {photo && failed !== photo
          ? <img src={photo} alt="" className="h-full w-full object-cover" onError={() => setFailed(photo)} />
          : <Icon className="h-5 w-5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-mono text-xs text-muted-foreground">{e.code}{e.inactive ? ' · inactive' : ''}</span>
        <span className="block truncate text-sm font-semibold">{e.name}</span>
        {e.subtitle && <span className="block truncate text-xs text-muted-foreground">{e.subtitle}</span>}
        {e.badge && <span className="mt-1 inline-block max-w-full truncate rounded bg-muted px-1.5 py-0.5 text-xs">{e.badge}</span>}
      </span>
    </Link>
  )
}
