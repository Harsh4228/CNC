// Machine connection (docs/machine-connection.md): what a machine reports itself through its connector.
import type { DowntimeReason } from './production'

export type MachineSignalState = 'RUNNING' | 'IDLE' | 'ALARM' | 'OFF'

export interface MachineConnectionStatus {
  /** A connector key is set */
  connected: boolean
  /** Heard from within the company's "not reporting" limit */
  reporting: boolean
  lastSignalAt: string | null
  state: MachineSignalState | null
  since: string | null
  spindleOn: boolean
  alarmCode: string | null
  alarmText: string | null
  partCount: number | null
  /** The machine is stopped and nobody gave a reason yet (the tablet asks) */
  waitingForReason: boolean
  /** Minutes per state over the last 24 hours (machine page only) */
  last24h?: { runningMin: number; idleMin: number; alarmMin: number; offMin: number; spindleMin: number; reportedMin: number } | null
}

export interface MachineStateRow {
  id: string
  state: MachineSignalState
  startedAt: string
  endedAt: string | null
  spindleOn: boolean
  alarmCode: string | null
  alarmText: string | null
  partCountStart: number | null
  partCountEnd: number | null
  downtimeLogId: string | null
  maintenanceTicketId: string | null
  downtimeReason: DowntimeReason | null
  ticketNo: string | null
}

export interface PartCountCheck {
  from: string
  to: string
  /** Pieces the controller counted (null: no counter readings in the window) */
  machineCount: number | null
  /** Pieces recorded on the tablet (good + rejected) */
  tabletCount: number
  result: 'MATCH' | 'MACHINE_MORE' | 'TABLET_MORE' | 'NO_MACHINE_DATA'
  difference: number
  jobs: { jobCardId: string; jcNo: string; tabletPieces: number }[]
}

export interface ConnectionSettings {
  stopWithoutReasonMin: number
  alarmTicketMin: number
  offlineAfterMin: number
}

export interface StopNeedingReason {
  id: string
  startTime: string
  endTime: string | null
  state: MachineSignalState | null
  alarmCode: string | null
  alarmText: string | null
}
