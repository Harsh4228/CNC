// Types of the CAM model editor (the stock, added features and fixtures of one model revision). Import from '@/lib/api'.
// All sizes are mm; positions are in the part's machining frame as seen from end A (X across, Y across, Z along the axis).

export const CAM_STOCK_SHAPES = [
  ['BOX', 'Block'], ['CYLINDER', 'Round bar'], ['TUBE', 'Tube'], ['FROM_MODEL', 'Model plus margin'], ['OUTLINE', 'Drawn outline'],
] as const
export type CamStockShape = (typeof CAM_STOCK_SHAPES)[number][0]

export interface CamStockEdit {
  shape: CamStockShape
  sizeX?: number; sizeY?: number; dia?: number; bore?: number
  height?: number | null
  centerX: number; centerY: number; topExtra: number; margin: number
  outline?: [number, number][]
}

export type CamFeatureEdit =
  | { id: string; type: 'HOLE'; side: 'A' | 'B'; x: number; y: number; dia: number; depth: number | null; note?: string }
  | { id: string; type: 'POCKET'; side: 'A' | 'B'; shape: 'RECT' | 'ROUND'; x: number; y: number; width?: number; length?: number; dia?: number; cornerR: number; depth: number; note?: string }
  | { id: string; type: 'BOSS'; side: 'A' | 'B'; shape: 'RECT' | 'ROUND'; x: number; y: number; width?: number; length?: number; dia?: number; cornerR: number; height: number; note?: string }
  | { id: string; type: 'CHAMFER'; side: 'A' | 'B'; where: string; size: number; note?: string }
  | { id: string; type: 'FILLET'; side: 'A' | 'B'; where: string; radius: number; note?: string }

export const CAM_EDIT_FIXTURE_KINDS = [
  ['VICE', 'Vice'], ['CHUCK', 'Chuck'], ['JAWS', 'Jaws'], ['CLAMP', 'Clamp'], ['BLOCK', 'Block'], ['PLATE', 'Plate'],
] as const
export type CamFixtureEditKind = (typeof CAM_EDIT_FIXTURE_KINDS)[number][0]
export interface CamFixtureEdit {
  id: string; name: string; kind: CamFixtureEditKind; shape: 'BOX' | 'CYLINDER'
  x: number; y: number; zTop: number
  sizeX?: number; sizeY?: number; dia?: number; height: number
  note?: string
}

/** What is saved: replaced as a whole */
export interface CamEditsDoc { stock: CamStockEdit | null; features: CamFeatureEdit[]; fixtures: CamFixtureEdit[] }

export interface CamResolvedStock {
  shape: 'BOX' | 'CYLINDER' | 'TUBE' | 'POLYGON'
  x: [number, number]; y: [number, number]; z: [number, number]
  dia: number | null; bore: number | null; cx: number; cy: number
  outline: [number, number][] | null
  text: string
}
export interface CamResolvedFixture {
  id: string; name: string; kind: CamFixtureEditKind; shape: 'BOX' | 'CYLINDER'
  x: [number, number]; y: [number, number]; z: [number, number]
  dia: number | null; cx: number; cy: number
  /** A body of the assembly file marked as a fixture (its box), not drawn in the editor */
  fromModel?: boolean
}
export interface CamEditMark { id: string; type: 'BOSS' | 'CHAMFER' | 'FILLET'; side: 'A' | 'B'; text: string }
export interface CamEditFinding { level: 'warn' | 'note'; text: string }
/** The overlay as the 3D view and the simulator read it */
export interface CamEditsView {
  stock: CamResolvedStock | null
  fixtures: CamResolvedFixture[]
  /** The added features as saved (to draw them) */
  features: CamFeatureEdit[]
  marks: CamEditMark[]
  /** Which entry became which hole / pocket id in the by-hand lists (H7, P3 …) */
  added: { id: string; to: string }[]
  notes: string[]
  findings: CamEditFinding[]
}
export interface CamModelEdits extends CamEditsDoc {
  updatedAt: string | null
  resolved: CamEditsView
  part: {
    turned: boolean; length: number; zMin: number; zMax: number; maxDia: number
    extent: { x: [number, number]; y: [number, number] }; modelHoles: number; modelPockets: number
  }
}
