import { cn } from '@/lib/utils'

/** The full Globe Overseas logo (globe mark + name). Set its height with className; width follows the logo's shape. */
export function BrandLogo({ className }: { className?: string }) {
  return <img src="/logo.png" alt="Globe Overseas" draggable={false} className={cn('block w-auto shrink-0 select-none', className)} />
}
