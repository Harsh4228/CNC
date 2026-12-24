import * as React from 'react'
import { cn } from '@/lib/utils'

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, title, ...props }, ref) => {
    // A value longer than the box: hovering shows all of it
    const full = title ?? (type !== 'password' && (typeof props.value === 'string' || typeof props.value === 'number') && String(props.value).length > 8 ? String(props.value) : undefined)
    return (
      <input
        type={type}
        title={full}
        className={cn(
          'flex h-9 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground ring-offset-background',
          'placeholder:text-muted-foreground/60',
          'file:border-0 file:bg-transparent file:text-sm file:font-medium',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
          'hover:border-muted-foreground/60 focus-visible:border-primary',
          'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-input',
          'transition-colors duration-150',
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = 'Input'

export { Input }
