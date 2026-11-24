// API calls: machine connection rules (docs/machine-rules.md) — state periods, part count check, limits, stop
// reasons. Import from '@/lib/api', not from this file. Connector keys and live readings: MachineConnectionPanel.
import api from './client'
import type { DowntimeReason } from '@/types/production'
import type { MachineConnectionStatus, MachineStateRow, PartCountCheck, ConnectionSettings, StopNeedingReason } from '@/types/machineState'

export const machineStateApi = {
  status: (machineId: string): Promise<MachineConnectionStatus> =>
    api.get(`/machine-connect/machines/${machineId}/status`).then((r) => r.data),
  history: (machineId: string, params?: { from?: string; to?: string }): Promise<MachineStateRow[]> =>
    api.get(`/machine-connect/machines/${machineId}/history`, { params }).then((r) => r.data),
  partCount: (machineId: string, params?: { from?: string; to?: string }): Promise<PartCountCheck> =>
    api.get(`/machine-connect/machines/${machineId}/part-count`, { params }).then((r) => r.data),
  getSettings: (): Promise<ConnectionSettings> =>
    api.get('/machine-connect/settings').then((r) => r.data),
  saveSettings: (s: ConnectionSettings): Promise<ConnectionSettings> =>
    api.put('/machine-connect/settings', s).then((r) => r.data),
  stopsNeedingReason: (machineId: string): Promise<StopNeedingReason[]> =>
    api.get(`/machine-connect/machines/${machineId}/stops-needing-reason`).then((r) => r.data),
  giveStopReason: (downtimeId: string, data: { reason: DowntimeReason; notes?: string }): Promise<{ ticketRaised: boolean }> =>
    api.post(`/machine-connect/stops/${downtimeId}/reason`, data).then((r) => r.data),
}
