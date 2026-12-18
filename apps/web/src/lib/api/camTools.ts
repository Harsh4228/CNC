// API calls: the CAM tool library (tools with holder, geometry and cutting data). Import from '@/lib/api'.
import api from './client'

export const CAM_TOOL_KINDS = [
  ['END_MILL', 'End mill'], ['DRILL', 'Drill'], ['TAP', 'Tap'], ['REAMER', 'Reamer'], ['CHAMFER_MILL', 'Chamfer mill'],
  ['FACE_MILL', 'Face mill'], ['TURN_INSERT', 'Turning tool'], ['GROOVE', 'Grooving tool'], ['THREAD', 'Thread tool'],
  ['T_SLOT_CUTTER', 'T-slot cutter'], ['DOVETAIL_CUTTER', 'Dovetail cutter'],
] as const
export type CamToolKind = (typeof CAM_TOOL_KINDS)[number][0]
export const CAM_MATERIAL_GROUPS = [
  ['P', 'Steel'], ['M', 'Stainless steel'], ['K', 'Cast iron'], ['N', 'Aluminium and brass'], ['S', 'Heat-resistant alloys'], ['H', 'Hardened steel'],
] as const
export type CamMaterialGroup = (typeof CAM_MATERIAL_GROUPS)[number][0]

export interface CamCuttingRow { group: CamMaterialGroup; vcMPerMin: number; feedPerToothMm?: number; feedPerRevMm?: number }
export interface CamLibraryTool {
  id: string; toolId: string; code: string; name: string; kind: CamToolKind
  diameterMm: string | null; flutes: number | null; cornerRadiusMm: string | null; tipDiameterMm: string | null
  stickOutMm: string | null; neckDiameterMm: string | null; headThicknessMm: string | null; neckLengthMm: string | null; flankAngleDeg: string | null; holderId: string | null; holderName: string | null; holderMaxRpm: number | null
  toolNumber: number | null; offsetNumber: number | null; lifeMinutes: number | null; usedMinutes?: string | null; usedResetAt?: string | null; cuttingData: CamCuttingRow[]; notes: string | null; isActive: boolean
}
export interface CamHolder {
  id: string; name: string; holderType: string | null; gaugeLengthMm: string | null; diameterMm: string | null
  maxRpm: number | null; notes: string | null; isActive: boolean
}
export interface CamMasterTool { id: string; code: string; name: string; toolType: string | null; size: string | null }
export interface CamToolCheck { ok: boolean; level: 'ok' | 'warn' | 'error'; text: string }
export interface CamToolSuggestion {
  rpm: number | null; feedMmPerMin: number | null; feedPerRevMm: number | null; vcMPerMin: number | null
  rpmLimited: boolean; checks: CamToolCheck[]
}
export interface CamToolSuggestInput {
  materialGroup: CamMaterialGroup; deepestCutMm?: number; featureMm?: number; featureKind?: 'HOLE' | 'POCKET'
  partDiameterMm?: number; machineMaxRpm?: number
}
/** Blank number fields are sent as null */
export type CamToolBody = Partial<Record<'diameterMm' | 'flutes' | 'cornerRadiusMm' | 'tipDiameterMm' | 'stickOutMm' | 'neckDiameterMm' | 'headThicknessMm' | 'neckLengthMm' | 'flankAngleDeg' | 'toolNumber' | 'offsetNumber' | 'lifeMinutes', number | null>> & {
  kind?: CamToolKind; holderId?: string | null; cuttingData?: CamCuttingRow[]; notes?: string; isActive?: boolean
}
export type CamHolderBody = Partial<Record<'gaugeLengthMm' | 'diameterMm' | 'maxRpm', number | null>> & {
  name?: string; holderType?: string; notes?: string; isActive?: boolean
}

export const camToolApi = {
  list: (params?: { search?: string; kind?: CamToolKind; kinds?: string; includeInactive?: boolean }): Promise<CamLibraryTool[]> =>
    api.get('/cam/tool-library', { params }).then((r) => r.data),
  masterTools: (search?: string): Promise<CamMasterTool[]> =>
    api.get('/cam/tool-library/master-tools', { params: { search } }).then((r) => r.data),
  create: (body: CamToolBody & { toolId: string; kind: CamToolKind }) =>
    api.post('/cam/tool-library', body).then((r) => r.data),
  update: (id: string, body: CamToolBody) => api.put(`/cam/tool-library/${id}`, body).then((r) => r.data),
  holders: (): Promise<CamHolder[]> => api.get('/cam/tool-library/holders').then((r) => r.data),
  createHolder: (body: CamHolderBody & { name: string }) => api.post('/cam/tool-library/holders', body).then((r) => r.data),
  updateHolder: (id: string, body: CamHolderBody) => api.put(`/cam/tool-library/holders/${id}`, body).then((r) => r.data),
  resetLife: (id: string) => api.post(`/cam/tool-library/${id}/reset-life`, {}).then((r) => r.data),
  suggest: (id: string, body: CamToolSuggestInput): Promise<CamToolSuggestion> =>
    api.post(`/cam/tool-library/${id}/suggest`, body).then((r) => r.data),
}
