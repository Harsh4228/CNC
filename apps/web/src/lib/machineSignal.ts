// Words for what a machine reports through its connector (docs/machine-connection.md), shared by the Live Board,
// the machine page and the tablet.
import type { MachineSignalState } from '@/types/machineConnect'

export const SIGNAL_LABEL: Record<MachineSignalState, string> = {
  RUNNING: 'Running', IDLE: 'Stopped', ALARM: 'Alarm', OFF: 'Switched off',
}

/** "12 min", "1 h 05 min" */
export const minutesText = (min: number) => {
  const m = Math.max(0, Math.round(min))
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`
}
