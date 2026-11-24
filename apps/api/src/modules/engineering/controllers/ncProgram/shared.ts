// Shared bits of the NC program handlers.

/** Proof of a simulation: screenshots or the report as PDF */
export const SIM_EVIDENCE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.pdf']

/** File extension a controller expects for a program (Siemens .mpf, Heidenhain .h, the rest .nc). */
export const ncExtension = (controller: string | null | undefined) =>
  controller?.toUpperCase() === 'SIEMENS' ? '.mpf' : controller?.toUpperCase() === 'HEIDENHAIN' ? '.h' : '.nc'
