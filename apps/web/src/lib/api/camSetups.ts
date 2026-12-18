// API calls: tombstone / pallet / fixture-plate setups (positions with their own work offset) and the one program for them.
// Import from '@/lib/api'.
import api from './client'
import type { CamCheckFinding } from './camMachines'

export type CamSetupKind = 'TOMBSTONE' | 'PALLET' | 'FIXTURE'
/** A saved position: numbers arrive as strings from the database */
export interface CamSetupPosition {
  id: string; setupName: string; kind: CamSetupKind; machineId: string | null; positionNo: number; label: string; workOffset: string
  zeroX: string | null; zeroY: string | null; zeroZ: string | null; rotaryAxis: 'A' | 'B' | null; rotaryAngle: string | null; notes: string | null; isActive: boolean
}
export interface CamSetupPositionBody {
  setupName: string; kind: CamSetupKind; machineId: string | null; positionNo: number; label: string; workOffset: string
  zeroX: number | null; zeroY: number | null; zeroZ: number | null; rotaryAxis: 'A' | 'B' | null; rotaryAngle: number | null; notes?: string | null
}
export interface CamSetupPositionResult {
  id: string; positionNo: number; label: string; workOffset: string; lines: number; tools: number[]; findings: CamCheckFinding[]; ok: boolean; travelChecked: boolean; minutes: number
  reach: { x: [number, number] | null; y: [number, number] | null; z: [number, number] | null }
}
export interface CamSetupProgram {
  setupName: string; machine: { id: string; name: string; control: string } | null
  code: string; ok: boolean; findings: CamCheckFinding[]; positions: CamSetupPositionResult[]; tools: number[]; totalMin: number; sheet: string[]
}

export const camSetupApi = {
  list: (setupName?: string): Promise<CamSetupPosition[]> => api.get('/cam/setups', { params: setupName ? { setupName } : {} }).then((r) => r.data),
  create: (body: CamSetupPositionBody): Promise<CamSetupPosition> => api.post('/cam/setups', body).then((r) => r.data),
  update: (id: string, body: Partial<CamSetupPositionBody> & { isActive?: boolean }): Promise<CamSetupPosition> => api.put(`/cam/setups/${id}`, body).then((r) => r.data),
  program: (body: { setupName: string; dialect: string; programNo?: number; safeZ?: number; programs: { positionId: string; code: string }[] }): Promise<CamSetupProgram> =>
    api.post('/cam/setups/program', body).then((r) => r.data),
}
