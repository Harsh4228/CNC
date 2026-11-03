import { useState } from 'react'
import { Delete } from 'lucide-react'
import { cn } from '@/lib/utils'

interface NumPadProps {
  onComplete: (pin: string) => void
  loading?: boolean
  error?: string | null
}

export function NumPad({ onComplete, loading, error }: NumPadProps) {
  const [pin, setPin] = useState('')

  const press = (digit: string) => {
    if (loading) return
    const next = (pin + digit).slice(0, 4)
    setPin(next)
    if (next.length === 4) {
      onComplete(next)
      setTimeout(() => setPin(''), 400)
    }
  }

  const del = () => {
    if (!loading) setPin(p => p.slice(0, -1))
  }

  return (
    <div className="flex flex-col items-center gap-6">
      {/* PIN dots */}
      <div className="flex gap-4">
        {[0, 1, 2, 3].map(i => (
          <div
            key={i}
            className={cn(
              'h-4 w-4 rounded-full border-2 transition-all duration-150',
              pin.length > i
                ? 'bg-primary border-primary scale-110'
                : 'border-muted-foreground/40',
            )}
          />
        ))}
      </div>

      {error && (
        <p className="text-sm font-medium text-destructive">{error}</p>
      )}

      {/* Keypad */}
      <div className="grid grid-cols-3 gap-3">
        {['1','2','3','4','5','6','7','8','9'].map(d => (
          <button
            key={d}
            onClick={() => press(d)}
            disabled={loading}
            className="h-16 w-16 rounded-2xl bg-secondary text-secondary-foreground text-2xl font-semibold
                       flex items-center justify-center active:scale-95 transition-transform
                       disabled:opacity-40 select-none touch-none"
          >
            {d}
          </button>
        ))}
        {/* Empty, 0, Delete */}
        <div />
        <button
          onClick={() => press('0')}
          disabled={loading}
          className="h-16 w-16 rounded-2xl bg-secondary text-secondary-foreground text-2xl font-semibold
                     flex items-center justify-center active:scale-95 transition-transform
                     disabled:opacity-40 select-none touch-none"
        >
          0
        </button>
        <button
          onClick={del}
          disabled={loading || pin.length === 0}
          className="h-16 w-16 rounded-2xl bg-secondary text-secondary-foreground
                     flex items-center justify-center active:scale-95 transition-transform
                     disabled:opacity-40 select-none touch-none"
        >
          <Delete className="h-5 w-5" />
        </button>
      </div>
    </div>
  )
}
