import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight, Home, ArrowLeft } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n'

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
  const t = useT()

  const handleBack = () => {
    if (onBack) { onBack(); return }
    if (backHref) navigate(backHref)
  }

  const hasBack = !!(backHref || onBack)

  return (
    <div className={cn('border-b border-border pb-5 mb-6', className)}>
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav className="mb-2 flex flex-wrap items-center gap-1 break-words text-xs text-muted-foreground">
          <Link to="/dashboard" className="hover:text-foreground">
            <Home className="h-3 w-3" />
          </Link>
          {breadcrumbs.map((bc, i) => (
            <span key={i} className="flex min-w-0 items-center gap-1">
              <ChevronRight className="h-3 w-3 opacity-40" />
              {bc.href ? (
                <Link to={bc.href} className="hover:text-foreground">{t(bc.label)}</Link>
              ) : (
                <span className={i === breadcrumbs.length - 1 ? 'text-foreground' : ''}>{t(bc.label)}</span>
              )}
            </span>
          ))}
        </nav>
      )}

      <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:flex-wrap">
        <div className="flex items-start gap-3 min-w-0">
          {hasBack && (
            <button
              onClick={handleBack}
              className="mt-0.5 shrink-0 flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-primary hover:bg-primary/5 transition-colors"
              aria-label={t('Go back')}
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="break-words text-xl font-semibold tracking-tight">{t(title)}</h1>
            {description && (
              <p className="mt-0.5 text-sm text-muted-foreground">{t(description)}</p>
            )}
          </div>
        </div>
        {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  )
}
