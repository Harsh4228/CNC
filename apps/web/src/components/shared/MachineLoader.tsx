import { motion, useReducedMotion } from 'framer-motion'
import { cn } from '@/lib/utils'
import { BrandLogo } from './BrandLogo'

interface Props {
  fullScreen?: boolean
  label?: string
  className?: string
  /** Compact for cards/dialogs; other sizes center in the page content area. */
  size?: 'sm' | 'md' | 'lg'
}

export function MachineLoader({ fullScreen, label, className, size = 'md' }: Props) {
  const reducedMotion = useReducedMotion()

  return (
    <div
      role="status"
      aria-label={label || 'Loading'}
      className={cn(
        'flex w-full min-w-0 flex-col items-center justify-center gap-4 px-4 py-6',
        size === 'sm' ? 'min-h-32' : 'min-h-[calc(100dvh-16rem)]',
        fullScreen && 'fixed inset-0 z-50 bg-background',
        className,
      )}
    >
      {/* CNC Spindle SVG */}
      <div className={cn('relative shrink-0', { sm: 'h-12 w-12', md: 'h-20 w-20', lg: 'h-28 w-28' }[size])}>
        {/* Outer static gear ring */}
        <svg viewBox="0 0 100 100" className="absolute inset-0 w-full h-full" fill="none">
          {/* Gear teeth */}
          {Array.from({ length: 12 }).map((_, i) => {
            const angle = (i * 30 * Math.PI) / 180
            const x1 = 50 + 44 * Math.cos(angle)
            const y1 = 50 + 44 * Math.sin(angle)
            const x2 = 50 + 38 * Math.cos(angle)
            const y2 = 50 + 38 * Math.sin(angle)
            return (
              <line key={i} x1={x1} y1={y1} x2={x2} y2={y2}
                stroke="hsl(216 75% 29%)" strokeWidth="5" strokeLinecap="round" />
            )
          })}
          {/* Ring */}
          <circle cx="50" cy="50" r="36" stroke="hsl(216 75% 29%)" strokeWidth="2" opacity="0.3" />
          {/* Inner circle */}
          <circle cx="50" cy="50" r="20" fill="hsl(215 25% 95%)" stroke="hsl(216 75% 29%)" strokeWidth="1.5" />
        </svg>

        {/* Spinning drill bit */}
        <motion.svg
          viewBox="0 0 100 100"
          className="absolute inset-0 w-full h-full"
          fill="none"
          animate={{ rotate: reducedMotion ? 0 : 360 }}
          transition={reducedMotion ? { duration: 0 } : { duration: 1.4, ease: 'linear', repeat: Infinity }}
        >
          {/* Cross arms */}
          <line x1="50" y1="30" x2="50" y2="70" stroke="hsl(216 75% 29%)" strokeWidth="3" strokeLinecap="round" />
          <line x1="30" y1="50" x2="70" y2="50" stroke="hsl(216 75% 29%)" strokeWidth="3" strokeLinecap="round" />
          <line x1="36" y1="36" x2="64" y2="64" stroke="hsl(216 75% 29%)" strokeWidth="1.5" strokeLinecap="round" opacity="0.5" />
          <line x1="64" y1="36" x2="36" y2="64" stroke="hsl(216 75% 29%)" strokeWidth="1.5" strokeLinecap="round" opacity="0.5" />
          {/* Center dot */}
          <circle cx="50" cy="50" r="4" fill="hsl(216 75% 29%)" />
        </motion.svg>

        <BrandLogo
          variant="mark"
          animated={false}
          className={cn(
            'absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white p-0.5',
            size === 'sm' ? 'h-4 w-4' : size === 'lg' ? 'h-9 w-9' : 'h-6 w-6',
          )}
        />

        {/* Orbiting sparks */}
        {[0, 120, 240].map((deg, i) => (
          <motion.div
            key={i}
            className="absolute inset-0"
            animate={{ rotate: reducedMotion ? deg : [deg, deg + 360] }}
            transition={reducedMotion ? { duration: 0 } : { duration: 1.8, ease: 'linear', repeat: Infinity, delay: i * 0.2 }}
          >
            <motion.div
              className="absolute"
              style={{ top: '4px', left: '50%', transform: 'translateX(-50%)' }}
              animate={{ scale: reducedMotion ? 1 : [0.5, 1.2, 0.5], opacity: reducedMotion ? 0.7 : [0.4, 1, 0.4] }}
              transition={reducedMotion ? { duration: 0 } : { duration: 1.8, repeat: Infinity, delay: i * 0.2 }}
            >
              <div className="h-2 w-2 rounded-full bg-amber-400" />
            </motion.div>
          </motion.div>
        ))}
      </div>

      {/* Toolpath scanlines */}
      <div className={cn('flex max-w-full flex-col gap-1.5', size === 'sm' ? 'w-16' : 'w-32')}>
        {[0, 0.25].map((delay, i) => (
          <div key={i} className="h-0.5 w-full rounded-full bg-muted overflow-hidden">
            <motion.div
              className="h-full rounded-full bg-primary/60"
              initial={{ x: reducedMotion ? '0%' : '-100%' }}
              animate={{ x: reducedMotion ? '0%' : '100%' }}
              transition={reducedMotion ? { duration: 0 } : { duration: 1.2, ease: 'easeInOut', repeat: Infinity, repeatDelay: 0.3, delay }}
            />
          </div>
        ))}
      </div>

      {label && (
        <p className="max-w-full break-words px-2 text-center text-xs text-muted-foreground tracking-widest uppercase">{label}</p>
      )}
    </div>
  )
}
