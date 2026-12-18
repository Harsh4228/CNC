// API calls: the CAM machine library, the review of a program against a machine, and the shop's probing lines. Import from '@/lib/api'.
import api from './client'
import type { CamKinematics } from '../kinematics'

export type CamMachineRotary = 'NONE' | 'A' | 'B' | 'AB'
/** A saved machine: numbers arrive as strings from the database */
export interface CamMachine {
  id: string; name: string; control: string
  travelX: string; travelY: string; travelZ: string; coordSign: 'NEGATIVE' | 'POSITIVE'
  maxRpm: number; maxFeed: number; rapidRate: number; toolChangeSec: string; toolPockets: number
  rotary: CamMachineRotary; machineType: string | null; notes: string | null; isActive: boolean
  /** The kinematic chain the shop typed; null = not typed */
  kinematics: CamKinematics | null
}
export interface CamMachineBody {
  name: string; control: string; travelX: number; travelY: number; travelZ: number; coordSign: 'NEGATIVE' | 'POSITIVE'
  maxRpm: number; maxFeed: number; rapidRate: number; toolChangeSec: number; toolPockets: number
  rotary: CamMachineRotary; machineType: string | null; notes?: string | null; isActive?: boolean
  /** Kinematics with the person's confirmation tick (the server records who and when); null clears them */
  kinematics?: (CamKinematics & { confirm?: boolean }) | null
}
export interface CamCheckFinding { level: 'refuse' | 'warn' | 'note'; text: string; line?: number }
export interface CamProgramReview {
  label: string
  check: { ok: boolean; travelChecked: boolean; findings: CamCheckFinding[]; reach: { x: [number, number] | null; y: [number, number] | null; z: [number, number] | null }; tools: number[]; unread: number }
  time: { cutMin: number; rapidMin: number; changeMin: number; dwellMin: number; totalMin: number; changes: number }
  cost: { ratePerHour: number | null; cost: number | null; rateText: string }
  timeUnread: number
}
export interface CamMachineReview { machine: { id: string; name: string; control: string }; programs: CamProgramReview[]; totalMin: number; totalCost: number | null; ok: boolean }
export type CamProbeKind = 'CORNER' | 'BORE' | 'BOSS'
export interface CamProbeTemplate { kind: CamProbeKind; lines: string[]; x?: number; y?: number; z?: number; d?: number }

export interface CamReleaseStatus { allowed: boolean; blockers: string[] }
export interface CamReleasePoint { x: number; y: number; z: number; a: number; c: number; rapid?: boolean }

export const camMachineApi = {
  list: (includeInactive = false): Promise<CamMachine[]> => api.get('/cam/machines', { params: { includeInactive } }).then((r) => r.data),
  create: (body: CamMachineBody) => api.post('/cam/machines', body).then((r) => r.data),
  update: (id: string, body: Partial<CamMachineBody>) => api.put(`/cam/machines/${id}`, body).then((r) => r.data),
  review: (id: string, body: { programs: { label: string; code: string; safeZ?: number }[]; zero?: { x: number; y: number; z: number } }): Promise<CamMachineReview> =>
    api.post(`/cam/machines/${id}/review`, body).then((r) => r.data),
  probing: (body: { code: string; control: string; templates: CamProbeTemplate[] }): Promise<{ code: string; inserted: number; warning: string }> =>
    api.post('/cam/machines/probing', body).then((r) => r.data),
  /** Why a multi-axis program may not be released as a machine program for this machine (empty = it may) */
  releaseStatus: (id: string): Promise<CamReleaseStatus> => api.get(`/cam/machines/${id}/multiaxis/status`).then((r) => r.data),
  /** The multi-axis path as a machine program; refused with plain reasons unless kinematics and the control's TCP word are typed and confirmed */
  release: (id: string, body: { label: string; feed: number; points: CamReleasePoint[] }): Promise<{ program: string; machine: string; warning: string }> =>
    api.post(`/cam/machines/${id}/multiaxis/release`, body).then((r) => r.data),
}

export type CamRoutineKind = 'SURFACE_X' | 'SURFACE_Y' | 'SURFACE_Z' | 'BORE' | 'BOSS' | 'WEB' | 'POCKET' | 'CORNER' | 'TOOL_LENGTH' | 'TOOL_DIAMETER'
export type CamRoutineBody = { control: 'FANUC' | 'HAAS'; kind: CamRoutineKind; mode?: 'SET' | 'CHECK'; code?: string } & Record<string, unknown>
export interface CamRoutineResult {
  title: string; lines: string[]; warnings: string[]; variables: { name: string; meaning: string }[]
  picture: { kind: CamRoutineKind; ball: number; cx: number; cy: number; shape: { type: 'circle' | 'rect' | 'none'; w: number; h: number; inside: boolean }; segments: { t: 'rapid' | 'pos' | 'probe'; x1: number; y1: number; x2: number; y2: number }[]; touches: { x: number; y: number }[] }
  code?: string
}
export interface CamProbeWords {
  words: { control: string; word: string; meaning: string; rule: string; source: string; confidence: 'high' | 'medium' | 'low'; note?: string }[]
  notFound: { control: string; topic: string; text: string }[]
  sources: { id: string; maker: string; title: string; url: string | null; checked: string }[]
}
export const camProbeApi = {
  routine: (body: CamRoutineBody): Promise<CamRoutineResult> => api.post('/cam/machines/probe-routine', body).then((r) => r.data),
  words: (): Promise<CamProbeWords> => api.get('/cam/machines/probe-words').then((r) => r.data),
}
