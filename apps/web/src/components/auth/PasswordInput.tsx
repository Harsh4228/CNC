import { forwardRef, useState, type KeyboardEvent } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Input, type InputProps } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export interface PasswordInputProps extends Omit<InputProps, 'type'> {
  /** current-password (sign in) or new-password (choosing one) — lets password managers fill / save it */
  autoComplete: 'current-password' | 'new-password' | 'off'
  /** Text of the show button for screen readers, e.g. "PIN" */
  noun?: string
}

/**
 * Every password field of the app: a show / hide button (NIST 800-63B recommends it — people see typos
 * instead of guessing), a Caps Lock warning, and the right autocomplete so browsers and password managers
 * fill and save it. Pasting is always allowed.
 */
export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  ({ className, noun = 'password', onKeyUp, onKeyDown, onBlur, ...props }, ref) => {
    const [visible, setVisible] = useState(false)
    const [capsLock, setCapsLock] = useState(false)
    const checkCaps = (e: KeyboardEvent<HTMLInputElement>) => setCapsLock(e.getModifierState?.('CapsLock') ?? false)
    const warnId = props.id ? `${props.id}-caps` : undefined

    return (
      <div className="space-y-1">
        <div className="relative">
          <Input
            {...props}
            ref={ref}
            type={visible ? 'text' : 'password'}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={cn('pr-10', className)}
            aria-describedby={[props['aria-describedby'], capsLock ? warnId : undefined].filter(Boolean).join(' ') || undefined}
            onKeyUp={(e) => { checkCaps(e); onKeyUp?.(e) }}
            onKeyDown={(e) => { checkCaps(e); onKeyDown?.(e) }}
            onBlur={(e) => { setCapsLock(false); onBlur?.(e) }}
          />
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? `Hide ${noun}` : `Show ${noun}`}
            aria-pressed={visible}
            title={visible ? `Hide ${noun}` : `Show ${noun}`}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
        {capsLock && (
          <p id={warnId} role="status" className="text-xs font-medium text-amber-700 dark:text-amber-400">Caps Lock is on</p>
        )}
      </div>
    )
  },
)
PasswordInput.displayName = 'PasswordInput'
