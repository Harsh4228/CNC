import { cn } from '@/lib/utils'
import { assetUrl, useBrand, type BrandScope } from '@/lib/brand'

interface BrandLogoProps {
  className?: string
  variant?: 'full' | 'mark'
  /** A specific image (e.g. a document's letterhead); otherwise the brand of `scope` */
  src?: string | null
  name?: string
  /** Whose brand: the company's (default when there is one) or the product's (home page, super admin) */
  scope?: BrandScope
  /** Disable motion on document letterheads. Print and reduced-motion modes are always static. */
  animated?: boolean
}

/**
 * The logo of the product or of the company (lib/brand.ts). Without an uploaded logo it shows the name as a
 * wordmark (or its first letter as a mark), never another company's artwork. Set the height with className; the
 * artwork keeps its aspect ratio within the available width.
 */
export function BrandLogo({ className, variant = 'full', src, name, scope = 'auto', animated = true }: BrandLogoProps) {
  const brand = useBrand(scope)
  const label = name || brand.name
  // src: an image; null: deliberately none (show the name); undefined / '': the brand's logo
  const image = src === null ? null : assetUrl(src || (variant === 'mark' ? brand.markUrl ?? brand.logoUrl : brand.logoUrl))

  if (image) {
    return (
      <img
        src={image}
        alt={label}
        draggable={false}
        className={cn(
          'brand-logo block h-10 w-auto max-w-full shrink-0 select-none object-contain',
          animated && 'brand-logo-animated',
          className,
        )}
      />
    )
  }

  // No logo uploaded yet: the name itself
  // The letter sits in its own tile, so a frame given by the caller (e.g. a white rounded box) cannot hide it
  return variant === 'mark' ? (
    <span role="img" aria-label={label} className={cn('brand-logo flex h-10 w-10 shrink-0 select-none', className)}>
      <span className="flex h-full w-full items-center justify-center rounded-[inherit] bg-primary font-bold text-primary-foreground">
        {label.trim().charAt(0).toUpperCase()}
      </span>
    </span>
  ) : (
    <span
      role="img"
      aria-label={label}
      className={cn('brand-logo flex h-10 max-w-full shrink-0 select-none items-center text-lg font-bold leading-tight tracking-tight text-primary', className)}
    >
      {/* A long company name wraps to a second line instead of being cut mid-letter */}
      <span className="line-clamp-2 min-w-0 break-words">{label}</span>
    </span>
  )
}
