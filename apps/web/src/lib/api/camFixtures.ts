// API calls: the CAM fixture library and the public reference collection behind it. Import from '@/lib/api'.
import api from './client'

export const CAM_FIXTURE_KINDS = [
  ['CHUCK', 'Lathe chuck'], ['SOFT_JAWS', 'Soft jaws'], ['VICE', 'Machine vice'], ['HOLDER', 'Tool holder'], ['TURRET_HOLDER', 'Turret holder'],
] as const
export type CamFixtureKind = (typeof CAM_FIXTURE_KINDS)[number][0]
export type CamConfidence = 'high' | 'medium' | 'low'

const SIZE_KEYS = ['outerDiaMm', 'lengthMm', 'boreMm', 'jawHeightMm', 'jawWidthMm', 'openingMm', 'bodyHeightMm', 'gaugeLengthMm', 'flangeDiaMm'] as const
export type CamFixtureSizeKey = (typeof SIZE_KEYS)[number]
export const CAM_FIXTURE_SIZE_KEYS = SIZE_KEYS
export const CAM_FIXTURE_SIZE_LABEL: Record<CamFixtureSizeKey, string> = {
  outerDiaMm: 'Outside diameter / jaw width (mm)', lengthMm: 'Length / thickness (mm)', boreMm: 'Through-hole (mm)', jawHeightMm: 'Jaw height (mm)',
  jawWidthMm: 'Jaw width (mm)', openingMm: 'Vice opening (mm)', bodyHeightMm: 'Body height (mm)', gaugeLengthMm: 'Gauge length (mm)', flangeDiaMm: 'Flange diameter (mm)',
}

/** A saved fixture: numbers arrive as strings from the database */
export interface CamFixture {
  id: string; name: string; kind: CamFixtureKind; maker: string | null; referenceId: string | null; source: string | null; confidence: string | null
  outerDiaMm: string | null; lengthMm: string | null; boreMm: string | null; jawHeightMm: string | null; jawWidthMm: string | null; openingMm: string | null
  bodyHeightMm: string | null; gaugeLengthMm: string | null; flangeDiaMm: string | null; maxRpm: number | null; taper: string | null
  notes: string | null; isActive: boolean
}
export interface CamFixtureBody extends Partial<Record<CamFixtureSizeKey | 'maxRpm', number | null>> {
  name?: string; kind?: CamFixtureKind; maker?: string; taper?: string; notes?: string; isActive?: boolean
  /** Typed in from the shop's own measuring (saved with source "measured") */
  measured?: boolean
}

export interface CamReferenceSource { id: string; maker: string; title: string; url: string | null; checked: string }
export interface CamReferencePreset extends Record<CamFixtureSizeKey, number | null> {
  id: string; kind: CamFixtureKind; maker: string; model: string; maxRpm: number | null; taper: string | null
  /** Steep taper / HSK: shank length behind the flange face, and the pull-stud or clamping thread (reference only) */
  taperLengthMm?: number | null; threadNote?: string | null
  source: string; confidence: CamConfidence; note?: string
}
export interface CamReferenceMCode { code: string; meaning: string; source: string; confidence: CamConfidence; note?: string }
export type CamLatheFunction = 'liveOn' | 'liveOff' | 'driveOn' | 'driveOff' | 'cClamp' | 'cUnclamp' | 'catcherOut' | 'catcherIn'
export interface CamBuilderExample {
  id: string; builder: string; scope: string; source: string; confidence: CamConfidence; note?: string
  codes: Partial<Record<CamLatheFunction, string>>; other: { code: string; meaning: string }[]
}
export interface CamReference {
  sources: CamReferenceSource[]; fixtures: CamReferencePreset[]
  controls: { id: string; name: string; standard: CamReferenceMCode[]; builderNote: string }[]
  builderExamples: CamBuilderExample[]; buildersNotFound: string[]
}

export const camFixtureApi = {
  list: (params?: { search?: string; kind?: CamFixtureKind; includeInactive?: boolean }): Promise<CamFixture[]> =>
    api.get('/cam/fixtures', { params }).then((r) => r.data),
  reference: (): Promise<CamReference> => api.get('/cam/fixtures/reference').then((r) => r.data),
  create: (body: CamFixtureBody & { name: string; kind: CamFixtureKind }) => api.post('/cam/fixtures', body).then((r) => r.data),
  createFromReference: (fromReference: string, name?: string) => api.post('/cam/fixtures', { fromReference, name }).then((r) => r.data),
  update: (id: string, body: CamFixtureBody) => api.put(`/cam/fixtures/${id}`, body).then((r) => r.data),
}
