// API calls: Ballooning (its own module). Import from '@/lib/api', not from this file.
import api, { NO_RETRY, type AiJobStart } from './client'

export interface BalloonDrawingRow {
  /** = drawingId (the record permanent delete works on) */
  id: string; drawingId: string; drawingNo: string; title: string | null; itemCode: string | null; itemName: string | null
  revId: string; revision: string; approvedAt: string | null; createdAt: string; balloons: number; dimensions: number
}
export interface BalloonDimension {
  id: string; balloonNo: string | null; dimensionName: string; dimensionType: string
  nominalValue: string | null; tolerancePlus: string | null; toleranceMinus: string | null
  balloonPage: number | null; anchorX: string | null; anchorY: string | null; balloonX: string | null; balloonY: string | null
  balloonColor: string | null; balloonSize: number | null; markW: string | null; markH: string | null
}
export interface BalloonDrawing {
  drawing: { revId: string; revision: string; approvedAt: string | null; drawingId: string; drawingNo: string; title: string | null; itemCode: string | null; itemId?: string | null }
  dimensions: BalloonDimension[]
  /** What the AI read from the title block (null = never read): used to start an item made from this drawing */
  reading: { title: string | null; drawingNo: string | null; material: string | null; company: string | null; partType: string | null; description: string | null; issueNo: string | null } | null
}
/** A balloon that points at the wrong spot, and where its dimension really is (null = not found) */
export interface WrongPlace { id: string; page: number; x: number | null; y: number | null }
export interface PlaceCheck { checked: number; ok: number; wrong: WrongPlace[]; notChecked: number }
export interface BalloonSave {
  rows: {
    id?: string; balloonNo: string | null; page: number | null; x: number | null; y: number | null; dimensionName: string; dimensionType: string
    anchorX?: number | null; anchorY?: number | null
    balloonColor?: string | null; balloonSize?: number | null; markW?: number | null; markH?: number | null
    nominalValue: string | null; tolerancePlus: string | null; toleranceMinus: string | null
  }[]
  deletes: string[]
}

export const ballooningApi = {
  list: (params?: object) =>
    api.get('/ballooning/drawings', { params }).then((r) => r.data),
  /** multipart: file, drawingNo, title? */
  upload: (data: FormData) =>
    api.post('/ballooning/drawings', data, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data),
  open: (revId: string): Promise<BalloonDrawing> =>
    api.get(`/ballooning/revisions/${revId}`).then((r) => r.data),
  save: (revId: string, body: BalloonSave): Promise<BalloonDrawing> =>
    api.put(`/ballooning/revisions/${revId}`, body, NO_RETRY).then((r) => r.data),
  /** AI reads the drawing and balloons every dimension */
  read: (revId: string) =>
    api.post(`/ballooning/revisions/${revId}/read`, {}, NO_RETRY).then((r) => r.data as AiJobStart),
  /** Second AI look at where each balloon points (job) */
  check: (revId: string) =>
    api.post(`/ballooning/revisions/${revId}/check`, {}, NO_RETRY).then((r) => r.data as AiJobStart),
  auto: (revId: string, renumber = false): Promise<{ total: number; placed: number; located?: { textPieces: number; marks: number; read: number; exact: number; tagged: number; ai: number; missing: number } | null }> =>
    api.post(`/ballooning/revisions/${revId}/auto`, { renumber }).then((r) => r.data),
  page: (revId: string, page: number) =>
    api.get(`/ballooning/revisions/${revId}/page.png`, { params: { page }, responseType: 'blob' })
      .then((r) => ({ blob: r.data as Blob, pageCount: Number(r.headers?.['x-page-count'] ?? 1) || 1 })),
  excel: (revId: string) =>
    api.get(`/ballooning/revisions/${revId}/dimensions.xlsx`, { params: { current: true }, responseType: 'blob' }).then((r) => r.data as Blob),
}
