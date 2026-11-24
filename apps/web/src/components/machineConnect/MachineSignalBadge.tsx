// What a machine reports itself through its connector (docs/machine-connection.md): the state the controller
// shows, since when, the alarm, the part counter — and "Not reporting" when the connector went quiet. Words and an
// icon with every colour (no information by colour alone).
import { AlertTriangle, CircleDot, PauseCircle, PowerOff, Radio, WifiOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useElapsedSec } from '@/lib/serverClock'
import { SIGNAL_LABEL, minutesText } from '@/lib/machineSignal'
import { useT } from '@/lib/i18n'
import type { MachineConnectionStatus, MachineSignalState } from '@/types/machineConnect'

const TONE: Record<MachineSignalState, string> = {
  RUNNING: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  IDLE: 'border-amber-200 bg-amber-50 text-amber-900',
  ALARM: 'border-red-200 bg-red-50 text-red-800',
  OFF: 'border-slate-200 bg-slate-50 text-slate-700',
}
const ICON: Record<MachineSignalState, typeof CircleDot> = { RUNNING: CircleDot, IDLE: PauseCircle, ALARM: AlertTriangle, OFF: PowerOff }

export function MachineSignalBadge({ signal, className }: { signal: MachineConnectionStatus; className?: string }) {
  const sec = useElapsedSec(signal.since)
  const t = useT()
  if (!signal.reporting || !signal.state) {
    return (
      <div className={cn('flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-700', className)}>
        <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span><b>{t('Machine not reporting')}</b>{signal.lastSignalAt
          ? ` · ${t('last heard {time}', { time: new Date(signal.lastSignalAt).toLocaleTimeString() })}`
          : ` · ${t('never connected')}`}</span>
      </div>
    )
  }
  const Icon = ICON[signal.state]
  return (
    <div className={cn('rounded-md border px-2 py-1.5 text-xs', TONE[signal.state], className)}>
      <div className="flex items-center gap-1.5">
        <Radio className="h-3.5 w-3.5 shrink-0 opacity-70" aria-label={t('Reported by the machine')} />
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <b>{t(SIGNAL_LABEL[signal.state])}</b>
        <span>· {minutesText(sec / 60)}</span>
        {signal.partCount !== null && <span className="ml-auto shrink-0 font-mono tabular-nums" title={t('Part counter of the controller')}>#{signal.partCount}</span>}
      </div>
      {signal.state === 'ALARM' && (signal.alarmCode || signal.alarmText) && (
        <p className="mt-0.5 truncate font-medium">{[signal.alarmCode, signal.alarmText].filter(Boolean).join(' — ')}</p>
      )}
      {signal.waitingForReason && <p className="mt-0.5 font-medium">{t("Waiting for the operator's reason")}</p>}
    </div>
  )
}
