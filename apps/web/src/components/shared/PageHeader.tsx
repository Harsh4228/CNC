import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight, Home, ArrowLeft } from 'lucide-react'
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
}

export function PageHeader({ title, description, actions, breadcrumbs, className, backHref, onBack }: PageHeaderProps) {
  const navigate = useNavigate()

  const handleBack = () => {
    if (onBack) { onBack(); return }
    if (backHref) navigate(backHref)
  }

  const hasBack = !!(backHref || onBack)

  // One compact band: breadcrumb on its own small line, then the title with its short description beside it
  // (one line, the full text on hover) and the page's buttons on the right
  return (
    <div className={cn('mb-4', className)}>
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
        </nav>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {hasBack && (
            <button
              onClick={handleBack}
              className="shrink-0 flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-primary hover:bg-primary/5 transition-colors"
              aria-label="Go back"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0">
            <h1 className="break-words text-lg font-semibold tracking-tight">{title}</h1>
            {description && (
              <p className="min-w-0 max-w-full truncate text-sm text-muted-foreground" title={typeof description === 'string' ? description : undefined}>{description}</p>
            )}
          </div>
        </div>
        {actions && <div className="flex max-w-full flex-wrap items-center gap-2 [&_button]:h-9">{actions}</div>}
      </div>
    </div>
  )
}
