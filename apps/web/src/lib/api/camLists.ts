// API calls: saved By-hand operation lists, copy to a similar model, templates. Import from '@/lib/api'.
import api, { NO_RETRY } from './client'
import type { CamManualOperation, CamZero } from './cam'
import type { CamSettings } from '../camSettings'

export type CamListKind = 'VMC' | 'LATHE'
/** What the By-hand screen sends to make the code; a saved list holds exactly this */
export interface CamVmcPayload { style?: CamSettings['style']; mill: CamSettings['mill'] & { workOffset?: number }; operations: CamManualOperation[]; zero?: CamZero }
export interface CamListRow {
  id: string; revisionId: string; name: string; kind: CamListKind; isTemplate: boolean; family: string | null
  itemCategory: string | null; notes: string | null; updatedAt: string
}
export interface CamTemplateRow extends CamListRow { model: string; revision: string }
export interface CamListFull extends CamListRow { payload: unknown }
export interface CamUnmapped { operation: number; kind: string; feature: string; description: string; reason: string }
export interface CamCopyResult {
  kind: CamListKind; payload: CamVmcPayload | null; saved: CamListRow | null; message: string | null
  report: { mapped: Record<string, string>; unmapped: CamUnmapped[]; uncovered: string[]; notes: string[] }
}
export interface CamListMeta { name?: string; notes?: string; isTemplate?: boolean; family?: string; itemCategory?: string }

export const camListApi = {
  forModel: (revId: string): Promise<CamListRow[]> => api.get('/cam/operation-lists', { params: { revId } }).then((r) => r.data),
  templates: (params?: { family?: string; itemCategory?: string; kind?: CamListKind }): Promise<CamTemplateRow[]> =>
    api.get('/cam/operation-lists/templates', { params }).then((r) => r.data),
  get: (id: string): Promise<CamListFull> => api.get(`/cam/operation-lists/${id}`).then((r) => r.data),
  create: (body: CamListMeta & { revId: string; kind: CamListKind; name: string; payload: unknown }): Promise<CamListRow> =>
    api.post('/cam/operation-lists', body, NO_RETRY).then((r) => r.data),
  update: (id: string, body: CamListMeta & { payload?: unknown }): Promise<CamListRow> =>
    api.put(`/cam/operation-lists/${id}`, body, NO_RETRY).then((r) => r.data),
  remove: (id: string) => api.delete(`/cam/operation-lists/${id}`, NO_RETRY).then((r) => r.data),
  /** Without a name only shows the result; with a name saves it on the target model */
  copy: (id: string, body: { targetRevId: string; name?: string }): Promise<CamCopyResult> =>
    api.post(`/cam/operation-lists/${id}/copy`, body, NO_RETRY).then((r) => r.data),
}
