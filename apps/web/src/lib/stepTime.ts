// Routing step times. Stored in minutes; cycle and load / unload are typed in seconds.

const n = (v: unknown) => {
  const x = Number(v)
  return v === '' || v === null || v === undefined || !Number.isFinite(x) ? 0 : x
}

export const minToSec = (min: unknown) => Math.round(n(min) * 60 * 100) / 100
/** Four decimals, as stored: 55 s = 0.9167 min */
export const secToMin = (sec: unknown) => String(Math.round((n(sec) / 60) * 10_000) / 10_000)

/** 55s · 29m 5s · 1h 5m · '' when there is no time */
export const formatStepTime = (min: unknown): string => {
  const total = Math.round(n(min) * 60)
  if (total <= 0) return ''
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h) return m ? `${h}h ${m}m` : `${h}h`
  if (m) return s ? `${m}m ${s}s` : `${m}m`
  return `${s}s`
}

/** One piece on the machine: cycle + load + measuring + unload (minutes). */
export const pieceMinutes = (cycleMin: unknown, loadMin: unknown, measureMin: unknown = 0, unloadMin: unknown = 0) => n(cycleMin) + n(loadMin) + n(measureMin) + n(unloadMin)

export const partsPerHour = (cycleMin: unknown, loadMin: unknown, measureMin: unknown = 0, unloadMin: unknown = 0): number | null => {
  const total = pieceMinutes(cycleMin, loadMin, measureMin, unloadMin)
  return total > 0 ? Math.round((60 / total) * 10) / 10 : null
}

/** Output ÷ input weight in %; null until both are set. */
export const materialYield = (inputKg: unknown, outputKg: unknown): number | null => {
  const input = n(inputKg)
  const output = n(outputKg)
  return input > 0 && output > 0 ? Math.round((output / input) * 1000) / 10 : null
}

// Tool pockets: stored as T01, T02… (also what AI plans and older routings use), shown as 1, 2…
export const pocketNumber = (position: string | null | undefined): number | null => {
  const match = position?.trim().match(/^T?0*(\d+)$/i)
  return match ? Number(match[1]) : null
}
export const pocketPosition = (pocket: number) => `T${String(pocket).padStart(2, '0')}`
