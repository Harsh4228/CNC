import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight, Home, ArrowLeft, Info } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

interface Breadcrumb {
  label: string
  href?: string
}

interface PageHeaderProps {
  title: string
  description?: string
  actions?: React.ReactNode
  breadcrumbs?: Breadcrumb[]
  className?: string
  /** Renders a ← back button to the left of the title. Pass a href or use `onBack` for custom logic. */
  backHref?: string
  onBack?: () => void
  /** The page's tab list (a <TabsList>): shown on the same line as the title and the buttons when there is room.
   *  The page wraps PageHeader and its tab contents in <Tabs>. */
  tabs?: React.ReactNode
}

export function PageHeader({ title, description, actions, breadcrumbs, className, backHref, onBack, tabs }: PageHeaderProps) {
  const navigate = useNavigate()

  const handleBack = () => {
    if (onBack) { onBack(); return }
    if (backHref) navigate(backHref)
  }

  const hasBack = !!(backHref || onBack)
  // With a breadcrumb the page's name is already there: no big title and no description line. The description is the small
  // (i) beside the breadcrumb, shown on click. The title stays for screen readers.
  const compact = !!(breadcrumbs && breadcrumbs.length > 0)
  const barNeeded = !compact || hasBack || !!tabs || !!actions

  // One compact band: breadcrumb on its own small line, then the title with its short description beside it
  // (one line, the full text on hover) and the page's buttons on the right
  return (
    <div className={cn('mb-5', className)}>
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav className="mb-1 flex flex-wrap items-center gap-1 break-words text-xs text-muted-foreground">
          <Link to="/dashboard" className="hover:text-foreground" aria-label="Home">
            <Home className="h-3 w-3" />
          </Link>
          {breadcrumbs.map((bc, i) => (
            <span key={i} className="flex min-w-0 items-center gap-1">
              <ChevronRight className="h-3 w-3 opacity-40" />
              {bc.href ? (
                <Link to={bc.href} className="hover:text-foreground">{bc.label}</Link>
              ) : (
                <span className={i === breadcrumbs.length - 1 ? 'text-foreground' : ''}>{bc.label}</span>
              )}
            </span>
          ))}
          {compact && description && (
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" aria-label="About this page" className="ml-1 rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
                  <Info className="h-3.5 w-3.5" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-80 text-sm">{description}</PopoverContent>
            </Popover>
          )}
        </nav>
      )}
      {compact && <h1 className="sr-only">{title}</h1>}

      {barNeeded && <div className="flex flex-col items-stretch gap-y-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4">
        <div className={cn('flex min-w-0 items-start gap-2.5', tabs ? 'sm:flex-1 xl:max-w-[45%] xl:flex-none' : 'sm:flex-1')}>
          {hasBack && (
            <button
              onClick={handleBack}
              className="shrink-0 flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-primary hover:bg-primary/5 transition-colors"
              aria-label="Go back"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          {!compact && <div className="min-w-0">
            <h1 className="break-words text-xl font-semibold leading-tight tracking-tight">{title}</h1>
            {description && (
              <p className="mt-0.5 line-clamp-2 max-w-3xl text-sm text-muted-foreground" title={typeof description === 'string' ? description : undefined}>{description}</p>
            )}
          </div>}
        </div>
        {/* Wide screens: title, tabs and buttons on one line. Narrower: the tabs get their own full row under the title
            (never cut off; they scroll sideways only on a phone), the buttons stay beside the title. */}
        {tabs && <div className="order-3 w-full max-w-full overflow-x-auto xl:order-none xl:w-auto xl:min-w-max xl:flex-1 [&>[role=tablist]]:max-w-none">{tabs}</div>}
        {actions && <div className="flex w-full max-w-full flex-wrap items-center gap-2 sm:order-2 sm:ml-auto sm:w-auto xl:order-none [&_button]:h-9">{actions}</div>}
      </div>}
    </div>
  )
}
