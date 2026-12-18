// API calls: CAM beyond 2.5D — tilted work planes (3+2 axis) and roughing by Z-level. Import from this file.
import api from './client'
import type { CamSettings } from '../camSettings'

export interface CamKinematics {
  type: 'TABLE_TABLE' | 'HEAD_TABLE'
  tiltAxis: 'A' | 'B'
  tiltSign: 1 | -1
  tiltOffset: number
  turnSign: 1 | -1
  turnOffset: number
  tiltMin: number
  tiltMax: number
  planeOn?: string
  planeOff?: string
}

export interface CamTiltedBody {
  kinematics: CamKinematics
  mill: CamSettings['mill'] & { workOffset?: number }
  holderDia: number
  stickOut: number
  firstWorkOffset: number
}

export type Vec3 = [number, number, number]
export interface CamTiltedPlane {
  id: string
  label: string
  normal: Vec3
  angles: { axis: 'A' | 'B'; tilt: number; turn: number; other: { tilt: number; turn: number } | null } | null
  frame: { o: Vec3; u: Vec3; v: Vec3; n: Vec3 } | null
  holes: { dia: number; x: number; y: number; top: number; bottom: number; through: boolean }[]
  pockets: number
  refused: string[]
  program: { code: string; minutes: number; tools: string[]; notes: string[]; workOffset: number } | null
}

export interface CamRoughingBody {
  dialect: 'FANUC' | 'SIEMENS'
  workOffset?: number
  programNo: number
  tool: { toolNo: number; dia: number; cornerRadius: number; stickOut: number; holderDia?: number }
  stepDown: number
  stepOver: number
  radialAllowance: number
  axialAllowance: number
  stockMargin: number
  safeZ: number
  cuttingSpeed: number
  feedPerTooth: number
  flutes: number
  rampAngle: number
  side: 'A' | 'B'
}

export interface CamRoughing {
  code: string
  minutes: number
  levels: number
  passes: number
  cutLength: number
  notes: string[]
  checked: { points: number; minGap: number }
  floorZ: number
}

export const camSurfaceApi = {
  /** The model's tilted work planes with their angles and code; changes nothing */
  tilted: (revId: string, body: CamTiltedBody): Promise<{ planes: CamTiltedPlane[]; warnings: string[] }> =>
    api.post(`/cam/models/${revId}/tilted`, body).then((r) => r.data),
  /** 3D roughing by Z-level; changes nothing */
  roughing: (revId: string, body: CamRoughingBody): Promise<CamRoughing> =>
    api.post(`/cam/models/${revId}/roughing`, body).then((r) => r.data),
  /** Roughing an STL file (multipart: file, settings as JSON text); the file is not kept */
  roughingStl: (file: File, body: CamRoughingBody): Promise<CamRoughing> => {
    const form = new FormData()
    form.append('file', file)
    form.append('settings', JSON.stringify(body))
    return api.post('/cam/roughing-stl', form, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data)
  },
}
