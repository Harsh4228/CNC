// Shared bits of the NC program handlers.

/** Proof of a simulation: screenshots or the report as PDF */
export const SIM_EVIDENCE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.pdf']

/**
 * File extension a controller expects for a program (Siemens .mpf, the rest .nc). Heidenhain: a conversational program
 * (it opens with BEGIN PGM) is .h, an ISO program (what CAM writes) is .i — the control reads each only by its type.
 */
export const ncExtension = (controller: string | null | undefined, code?: string) => {
  const c = controller?.toUpperCase()
  if (c === 'SIEMENS') return '.mpf'
  if (c === 'HEIDENHAIN') return code !== undefined && !/BEGIN\s+PGM/i.test(code.slice(0, 400)) ? '.i' : '.h'
  return '.nc'
}
