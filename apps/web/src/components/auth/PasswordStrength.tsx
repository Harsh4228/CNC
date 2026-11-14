import { passwordProblem, passwordStrength, STRENGTH_LABEL, type PasswordContext } from '@/lib/passwordPolicy'
import { cn } from '@/lib/utils'

const BAR = ['bg-destructive', 'bg-destructive', 'bg-amber-500', 'bg-emerald-500', 'bg-emerald-600']

/**
 * Live feedback under a new-password field: a 4-step meter and, when the password would be refused, the reason
 * (same rules as the server). Long passphrases ("blue lathe runs at noon") score best.
 */
export function PasswordStrength({ password, context, id }: { password: string; context?: PasswordContext; id?: string }) {
  if (!password) {
    return <p id={id} className="text-xs text-muted-foreground">At least 8 characters. A short sentence is easy to remember and hard to guess.</p>
  }
  const strength = passwordStrength(password, context)
  const problem = passwordProblem(password, context)
  return (
    <div id={id} className="space-y-1" aria-live="polite">
      <div className="flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={cn('h-1 flex-1 rounded-full', strength >= i ? BAR[strength] : 'bg-muted')} />
        ))}
      </div>
      <p className={cn('text-xs', problem ? 'text-destructive' : 'text-muted-foreground')}>
        <span className="font-medium">{STRENGTH_LABEL[strength]}</span>
        {problem ? ` — ${problem}` : strength < 3 ? ' — longer is stronger' : ''}
      </p>
    </div>
  )
}
