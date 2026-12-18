// Shared types of the CAM reference collection: published, public facts (sizes, M-codes, cutting ranges), each row
// with the source it came from and how far it can be trusted. Nothing here is a copy of a catalogue's text or drawings.
export type Confidence = 'high' | 'medium' | 'low'

/** high = read from the maker's or standard body's own page in this research; medium = consistent across several
 * secondary pages, or well-known and not re-fetched; low = reconstructed from a garbled extract or a typical value */
export interface Sourced { source: string; confidence: Confidence; note?: string }

export interface Source {
  id: string
  maker: string
  title: string
  /** null when the document is paid or only available on request */
  url: string | null
  /** What was actually checked */
  checked: string
}

export type FixtureKind = 'CHUCK' | 'SOFT_JAWS' | 'VICE' | 'HOLDER' | 'TURRET_HOLDER'
export const FIXTURE_KINDS: FixtureKind[] = ['CHUCK', 'SOFT_JAWS', 'VICE', 'HOLDER', 'TURRET_HOLDER']

/** One preset of the fixture library; every size is in mm unless named otherwise. null = not published / not found. */
export interface FixturePreset extends Sourced {
  id: string
  kind: FixtureKind
  maker: string
  model: string
  /** Chuck / holder body outside diameter, or the vice's jaw width */
  outerDiaMm: number | null
  /** Chuck thickness, holder body length, or the vice's base length */
  lengthMm: number | null
  boreMm: number | null
  /** Jaw height above the base (vice) or jaw height (chuck) */
  jawHeightMm: number | null
  jawWidthMm: number | null
  /** Vice opening (largest part width) */
  openingMm: number | null
  bodyHeightMm: number | null
  /** Tool holders: flange face to tool tip reference; the flange diameter is flangeDiaMm */
  gaugeLengthMm: number | null
  flangeDiaMm: number | null
  maxRpm: number | null
  taper: string | null
  /** Steep taper / HSK: length of the taper shank behind the flange face (not stored in the fixture library; the simulator's outline uses it) */
  taperLengthMm: number | null
  /** Pull-stud or clamping thread */
  threadNote: string | null
}
