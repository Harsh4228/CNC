/**
 * The app's detail-page frame (Item, Customer, Vendor, Machine, Routing …). Same behaviour everywhere:
 *
 *   <DetailPage>                         View / Edit mode for the page (?mode=edit opens it in edit mode)
 *     <Tabs value={tab} onValueChange={setTab}>
 *       <DetailHeader title=… tabs=[…] />  sticky bar: breadcrumbs, title, badges, subtitle, tabs,
 *                                          Back · Edit ↔ View · Save
 *       …tab contents; sections with drafts call useEditSection(name, dirty, { save, discard })
 *
 * The logic (one Save for all sections, Save / Don't save / Cancel on View / leaving the page, colours) is in
 * EditMode.tsx; this file is only the frame.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EditModeProvider, EditModeActions, EditingPill, useEditMode } from './EditMode'

/** View / Edit mode for one detail page. "Edit" in a list opens the page with ?mode=edit (removed again here). */
export function DetailPage({ children }: { children: ReactNode }) {
  const [params, setParams] = useSearchParams()
  const [initial] = useState(() => params.get('mode') === 'edit')
  useEffect(() => {
    if (!params.has('mode')) return
    const next = new URLSearchParams(params)
    next.delete('mode')
    setParams(next, { replace: true })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <EditModeProvider initialEditing={initial}>{children}</EditModeProvider>
}

/** Link target for a list's "Edit" action: the detail page, opened in edit mode */
export const editUrl = (path: string) => `${path}${path.includes('?') ? '&' : '?'}mode=edit`

export interface DetailCrumb { label: string; href?: string }
export interface DetailTab { value: string; label: ReactNode }

export function DetailHeader({ breadcrumbs, title, badges, subtitle, backTo, canEdit = true, actions, tabs }: {
  breadcrumbs?: DetailCrumb[]
  title: ReactNode
  /** Status badges next to the title (Released / Active …) */
  badges?: ReactNode
  /** Second line: code, numbers, … */
  subtitle?: ReactNode
  /** Where "Back" goes (e.g. the list) */
  backTo: string
  /** Permission to edit: without it the Edit button is hidden */
  canEdit?: boolean
  /** Extra buttons before Back (page actions that are not editing, e.g. "Record payment") */
  actions?: ReactNode
  /** Tab row inside the sticky bar — the page must wrap DetailHeader and its contents in <Tabs> */
  tabs?: DetailTab[]
}) {
  const navigate = useNavigate()
  const { editing, stopEdit } = useEditMode()
  // ?mode=edit without the permission to edit: stay in view mode
  useEffect(() => { if (!canEdit && editing) stopEdit() }, [canEdit, editing]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      {breadcrumbs?.length ? (
        <nav className="mb-4 flex flex-wrap items-center gap-1 break-words text-sm text-muted-foreground">
          {breadcrumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="h-3.5 w-3.5" />}
              {c.href
                ? <Link to={c.href} className="hover:text-foreground">{c.label}</Link>
                : <span className={i === breadcrumbs.length - 1 ? 'truncate text-foreground' : ''}>{c.label}</span>}
            </span>
          ))}
        </nav>
      ) : null}

      {/* Sticky under the app's top bar; same white bar in both modes — edit mode = navy line + "Edit mode" badge */}
      <div className={`sticky top-16 z-20 -mx-4 bg-background/95 px-4 md:-mx-6 md:px-6 pb-2 pt-3 backdrop-blur transition-[border-color,box-shadow,background-color] duration-200 ease-out motion-reduce:transition-none ${editing ? 'border-b-2 border-primary shadow-sm' : 'border-b'}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-xl font-bold">{title}</h1>
              {badges}
              <EditingPill />
            </div>
            {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {actions}
            <Button variant="outline" onClick={() => navigate(backTo)}>
              <ArrowLeft className="mr-2 h-4 w-4" />Back
            </Button>
            {canEdit && <span key={editing ? 'editing' : 'viewing'} className="app-state-enter inline-flex flex-wrap gap-2"><EditModeActions /></span>}
          </div>
        </div>
        {tabs?.length ? (
          <TabsList className="mt-2 h-auto w-full flex-nowrap">
            {tabs.map(t => <TabsTrigger key={t.value} value={t.value} className="min-w-max max-w-none flex-1">{t.label}</TabsTrigger>)}
          </TabsList>
        ) : null}
      </div>
    </>
  )
}
