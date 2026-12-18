// API calls: prove-out record of an NC program version, the compare with the shop's own program, and proof state by drawing revision.
// Import from '@/lib/api'.
import api from './client'

export const PROVE_STEP_KEYS = ['READ_THROUGH', 'DRY_RUN', 'SINGLE_BLOCK', 'FIRST_PART', 'FIRST_OFF'] as const
export type ProveStepKey = (typeof PROVE_STEP_KEYS)[number]
export type ProveResult = 'PASS' | 'FAIL' | 'NOTE'
export type ProofCode = 'NOT_YET' | 'DRY_RUN_DONE' | 'FIRST_PART' | 'FAILED'
export interface ProofState { code: ProofCode; label: string; detail: string }
export interface ProveMeasurement { feature: string; nominal: string; measured: string; unit?: string | null }
export interface ProveEntry {
  id: string; step: ProveStepKey; result: ProveResult; note: string | null; measurements: ProveMeasurement[] | null
  doneByName: string | null; doneAt: string; createdAt: string; recordedByName: string | null; gaps: (number | null)[]
}
export interface ProveStepRow { key: ProveStepKey; label: string; what: string; latest: ProveEntry | null }
export interface ProveOutRecord { state: ProofState; steps: ProveStepRow[]; entries: ProveEntry[] }
export interface ProveOutBody { step: ProveStepKey; result: ProveResult; note?: string | null; doneByName?: string | null; doneAt?: string; measurements?: ProveMeasurement[] }
export interface ProofByRevision { programId: string; programNo: string; versionId: string; version: number; status: string; proof: ProofState }

export type DiffKind = 'tool' | 'speed' | 'feed' | 'offset' | 'cycle' | 'depth' | 'position' | 'mcode' | 'motion' | 'other'
export interface DiffSide { n: number; text: string }
export interface DiffRow { type: 'same' | 'changed' | 'only_ours' | 'only_theirs'; ours: DiffSide | null; theirs: DiffSide | null; notes: { kind: DiffKind; text: string }[] }
export interface CompareResult {
  rows: DiffRow[]
  summary: {
    blocks: { ours: number; theirs: number; same: number; changed: number; onlyOurs: number; onlyTheirs: number }
    byKind: Partial<Record<DiffKind, number>>; movedBlocks: number; lines: string[]
    time: { ours: { minutes: number | null }; theirs: { minutes: number | null } }
    cutMoves: { ours: number; theirs: number }
  }
}

export const proveOutApi = {
  get: (programId: string, versionId: string): Promise<ProveOutRecord> => api.get(`/engineering/nc-programs/${programId}/versions/${versionId}/prove-out`).then((r) => r.data),
  add: (programId: string, versionId: string, body: ProveOutBody) => api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/prove-out`, body).then((r) => r.data),
  compare: (programId: string, versionId: string, theirs: string): Promise<CompareResult> =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/compare`, { theirs }).then((r) => r.data),
  byRevision: (revId: string): Promise<ProofByRevision[]> => api.get(`/engineering/nc-programs/proof-by-revision/${revId}`).then((r) => r.data),
}
