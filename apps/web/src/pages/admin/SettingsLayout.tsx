import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface SettingsSectionDef {
  key: string
  label: string
  hint: string
  icon: LucideIcon
}

/**
 * Settings page frame: a left menu (a wrapping row on tablets) and the one chosen section on the right,
 * so a long settings page is never one endless scroll.
 */
export function SettingsLayout({ sections, active, onChange, children }: {
  sections: SettingsSectionDef[]
  active: string
  onChange: (key: string) => void
  children: React.ReactNode
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-6">
      <nav aria-label="Settings sections" className="flex flex-wrap gap-1 lg:sticky lg:top-4 lg:h-fit lg:flex-col lg:flex-nowrap">
        {sections.map((s) => {
          const Icon = s.icon
          const on = s.key === active
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => onChange(s.key)}
              aria-current={on ? 'page' : undefined}
              title={s.hint}
              className={cn(
                'flex items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors',
                on ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="min-w-0 truncate">{s.label}</span>
            </button>
          )
        })}
      </nav>
      <div className="min-w-0 space-y-4">{children}</div>
    </div>
  )
}

/** Titled group of fields inside a section */
export function SettingsGroup({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border bg-card p-4 sm:p-5">
      <div className="mb-4">
        <h2 className="text-base font-semibold">{title}</h2>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

/** Bar pinned to the bottom of the screen while a form has unsaved changes */
export function StickySaveBar({ dirty, saving, onSave, onDiscard, label = 'Save changes' }: {
  dirty: boolean
  saving: boolean
  onSave: () => void
  onDiscard: () => void
  label?: string
}) {
  return (
    <div className="sticky bottom-0 z-20 -mx-1 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background/95 px-4 py-3 shadow-lg backdrop-blur">
      <p className="text-sm text-muted-foreground">{dirty ? 'You have unsaved changes.' : 'All changes saved.'}</p>
      <div className="flex gap-2">
        <button type="button" disabled={!dirty || saving} onClick={onDiscard}
          className="h-9 rounded-md px-3 text-sm text-muted-foreground hover:bg-accent disabled:opacity-50">Discard</button>
        <button type="button" disabled={!dirty || saving} onClick={onSave}
          className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
          {saving ? 'Saving…' : label}
        </button>
      </div>
    </div>
  )
}
