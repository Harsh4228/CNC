// 3D model files: which ones the server reads (apps/api services/model3d.ts and modules/cam/cam.service.ts).
// NX, SolidWorks and Solid Edge part files are read through the Parasolid solid they keep inside; Creo, Inventor and
// CATIA files are kept as files and the server says what to export.

/** Read by CAM and routing planning: the solid's real faces */
export const CAM_MODEL_FILE = /\.(stp|step|x_t|igs|iges|x_b|xmt_txt|xmt_bin|prt|sldprt|par|psm)$/i
export const CAM_MODEL_ACCEPT = '.step,.stp,.igs,.iges,.x_t,.x_b,.prt,.sldprt,.par,.psm'
export const CAM_MODEL_WORDS = 'STEP, IGES, Parasolid (.x_t / .x_b), NX .prt, SolidWorks .sldprt or Solid Edge .par'

/** Measured for size, volume and round faces: the CAM files and the meshes (STL, OBJ) */
export const MEASURED_MODEL_FILE = /\.(stp|step|x_t|igs|iges|x_b|xmt_txt|xmt_bin|prt|sldprt|par|psm|stl|obj)$/i

/** The toast after a 3D model upload: the server says whether it could read the file, and if not why */
export function modelUploadToast(result: unknown): { title: string; description?: string; variant?: 'destructive' } {
  const r = (result ?? {}) as { readable?: boolean; note?: string | null }
  if (r.readable === false) return { title: '3D model attached, but it cannot be read', description: r.note ?? undefined, variant: 'destructive' }
  return { title: '3D model attached' }
}
