import { LANGS, useLangStore, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/**
 * EN / ગુ / हि — the language of this tablet (kept on the device). One compact group of big keys (48 px), on the
 * tablet sign-in screen and in the operator panel's top bar.
 */
export function LanguageSwitch({ className }: { className?: string }) {
  const lang = useLangStore((s) => s.lang)
  const setLang = useLangStore((s) => s.setLang)
  const t = useT()
  return (
    <div role="group" aria-label={t('lang.choose')} className={cn('flex shrink-0 overflow-hidden rounded-lg border border-border bg-muted', className)}>
      {LANGS.map((l) => (
        <button
          key={l.code}
          type="button"
          lang={l.code}
          aria-pressed={lang === l.code}
          aria-label={l.name}
          title={l.name}
          onClick={() => setLang(l.code)}
          className={cn(
            'flex h-12 min-w-12 items-center justify-center px-2 text-sm font-bold transition-colors',
            lang === l.code ? 'bg-primary text-primary-foreground' : 'text-foreground hover:bg-accent',
          )}
        >
          {l.label}
        </button>
      ))}
    </div>
  )
}
