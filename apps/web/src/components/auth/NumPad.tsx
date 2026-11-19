import { useEffect, useRef, useState } from 'react'
import { Delete, Eye, EyeOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n'

interface NumPadProps {
  onComplete: (pin: string) => void
  loading?: boolean
  error?: string | null
  /** What is being entered, for screen readers ("machine PIN", "your PIN") */
  label?: string
}

const LENGTH = 4

/**
 * PIN pad of the shop-floor tablet: big keys (64 px), digits hidden as dots with a show / hide button, a
 * physical keyboard works too (digits, Backspace), and screen readers hear how many digits are entered.
 */
export function NumPad({ onComplete, loading, error, label }: NumPadProps) {
  const t = useT()
  const what = label ?? t('numpad.pin')
  const [pin, setPin] = useState('')
  const [visible, setVisible] = useState(false)
  const pinRef = useRef(pin)
  pinRef.current = pin

  const press = (digit: string) => {
    if (loading) return
    const next = (pinRef.current + digit).slice(0, LENGTH)
    setPin(next)
    if (next.length === LENGTH) {
      onComplete(next)
      setTimeout(() => setPin(''), 400)
    }
  }

  const del = () => {
    if (!loading) setPin((p) => p.slice(0, -1))
  }

  // A tablet with a keyboard (or a PC at the machine): type the PIN
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if (/^\d$/.test(e.key)) { e.preventDefault(); press(e.key) }
      else if (e.key === 'Backspace') { e.preventDefault(); del() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // press / del read the latest PIN through pinRef
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading])

  const key = 'operator-choice h-16 w-16 rounded-xl border bg-card text-foreground text-2xl font-semibold shadow-sm flex items-center justify-center hover:border-primary hover:bg-primary/5 active:bg-primary/10 disabled:opacity-40 select-none touch-manipulation'

  return (
    <div className="flex flex-col items-center gap-6">
      {/* PIN: dots, or the digits while "show" is on */}
      <div className="flex items-center gap-3">
        <div className="flex gap-4" aria-hidden="true">
          {Array.from({ length: LENGTH }, (_, i) => (
            visible && pin[i] !== undefined ? (
              <span key={i} className="flex h-6 w-4 items-center justify-center text-xl font-bold tabular-nums text-primary">{pin[i]}</span>
            ) : (
              <div
                key={i}
                className={cn(
                  'h-4 w-4 rounded-full border-2 transition-all duration-150 motion-reduce:transition-none motion-reduce:transform-none',
                  pin.length > i ? 'scale-110 border-primary bg-primary' : 'border-muted-foreground/40',
                )}
              />
            )
          ))}
        </div>
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? t('numpad.hide', { what }) : t('numpad.show', { what })}
          aria-pressed={visible}
          className="flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          {visible ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
        </button>
      </div>
      <p className="sr-only" aria-live="polite">{t('numpad.entered', { n: pin.length, total: LENGTH })}</p>

      {error && (
        <p role="alert" className="text-center text-sm font-medium text-destructive">{error}</p>
      )}

      {/* Keypad */}
      <div className="grid grid-cols-3 gap-3" role="group" aria-label={t('numpad.keypad', { what })}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} type="button" onClick={() => press(d)} disabled={loading} className={key}>{d}</button>
        ))}
        <div />
        <button type="button" onClick={() => press('0')} disabled={loading} className={key}>0</button>
        <button type="button" onClick={del} aria-label={t('numpad.delete')} disabled={loading || pin.length === 0} className={key}>
          <Delete className="h-5 w-5" />
        </button>
      </div>
    </div>
  )
}
