// Tool life against the minutes a library tool has already cut. Pure: the screens show the text.
export type LifeLevel = 'ok' | 'near' | 'over'
export interface LifeState { level: LifeLevel; left: number; text: string }

/** `life` and `used` in cutting minutes. null when the tool has no life saved. */
export function toolLifeState(life: number | string | null | undefined, used: number | string | null | undefined): LifeState | null {
  const l = Number(life), u = Number(used ?? 0)
  if (!life || !Number.isFinite(l) || l <= 0) return null
  const left = Math.round((l - (Number.isFinite(u) ? u : 0)) * 10) / 10
  if (left <= 0) return { level: 'over', left: 0, text: `Tool life used up: ${u} of ${l} min cut. Fit a new tool or edge, then start the count again in the tool library.` }
  if (left <= 0.2 * l) return { level: 'near', left, text: `Tool life nearly used: ${left} min left of ${l} min.` }
  return { level: 'ok', left, text: `${left} min of life left (of ${l} min).` }
}
