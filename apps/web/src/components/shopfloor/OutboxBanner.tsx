/**
 * The operator's view of the tablet outbox (lib/outbox): how many actions wait for the network, that work can go on,
 * and — rarely — an action the server refused when it finally arrived (e.g. the task was finished meanwhile).
 */
import { CloudOff, RefreshCw, AlertTriangle } from 'lucide-react'
import { useOutbox, dismissFailures, flushOutbox } from '@/lib/outbox'
import { useAuthStore } from '@/stores/auth.store'
import { useT } from '@/lib/i18n'

export function OutboxBanner() {
  const t = useT()
  const { pending, failures, sending } = useOutbox()
  const offline = useAuthStore((s) => s.offline)
  if (!pending.length && !failures.length) return null

  return (
    <div className="m-3 mb-0 space-y-2">
      {pending.length > 0 && (
        <div role="status" className="flex items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
          <CloudOff className="h-5 w-5 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{t.p('outbox.waiting', pending.length)}</p>
            <p className="text-xs">{offline ? t('outbox.offlineHint') : t('outbox.saved')}</p>
          </div>
          <button type="button" onClick={() => void flushOutbox()} disabled={sending}
            className="flex h-11 min-w-[44px] items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 text-sm font-medium disabled:opacity-60"
            aria-label={t('common.retry')}>
            <RefreshCw className={sending ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
            <span className="hidden sm:inline">{sending ? t('outbox.sending') : t('common.retry')}</span>
          </button>
        </div>
      )}
      {failures.length > 0 && (
        <div role="alert" className="flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-red-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{t('outbox.failedTitle')}</p>
            <ul className="text-xs">{failures.map(f => <li key={f.key}>{t('outbox.failed', { label: f.label, message: f.message })}</li>)}</ul>
          </div>
          <button type="button" onClick={dismissFailures}
            className="flex h-11 min-w-[44px] items-center justify-center rounded-lg border border-red-300 bg-white px-3 text-sm font-medium">
            {t('outbox.ok')}
          </button>
        </div>
      )}
    </div>
  )
}
