import { cn } from '@/lib/utils'

interface BrandLogoProps {
  className?: string
  variant?: 'full' | 'mark'
  src?: string | null
  name?: string
  /** Disable motion on document letterheads. Print and reduced-motion modes are always static. */
  animated?: boolean
}

/** Set the height with className; the artwork keeps its aspect ratio within the available width. */
export function BrandLogo({ className, variant = 'full', src, name = 'Globe Overseas', animated = true }: BrandLogoProps) {
  return (
    <img
      src={src || (variant === 'mark' ? '/logo-mark.png' : '/logo.png')}
      alt={name}
      draggable={false}
      className={cn(
        'brand-logo block h-10 w-auto max-w-full shrink-0 select-none object-contain',
        animated && 'brand-logo-animated',
        className,
      )}
    />
  )
}
