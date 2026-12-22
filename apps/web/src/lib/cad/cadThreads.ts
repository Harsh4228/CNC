// Standard metric threads for tapped holes (ISO 262 coarse series and the common fine pitches, ISO 724). A tapped hole is
// modelled at its tap-drill diameter, the way a shop drills it before tapping; the thread size is kept on the feature.
// Tap drill: the standard chart value for the coarse series; major diameter minus the pitch for fine pitches.

export interface Thread { name: string; major: number; pitch: number; tapDrill: number }

const coarse: [string, number, number, number][] = [
  ['M2', 2, 0.4, 1.6], ['M2.5', 2.5, 0.45, 2.05], ['M3', 3, 0.5, 2.5], ['M4', 4, 0.7, 3.3], ['M5', 5, 0.8, 4.2], ['M6', 6, 1, 5],
  ['M8', 8, 1.25, 6.8], ['M10', 10, 1.5, 8.5], ['M12', 12, 1.75, 10.2], ['M14', 14, 2, 12], ['M16', 16, 2, 14], ['M18', 18, 2.5, 15.5],
  ['M20', 20, 2.5, 17.5], ['M22', 22, 2.5, 19.5], ['M24', 24, 3, 21], ['M27', 27, 3, 24], ['M30', 30, 3.5, 26.5], ['M33', 33, 3.5, 29.5],
  ['M36', 36, 4, 32],
]

const round1 = (x: number) => Math.round(x * 10) / 10

const fine: [number, number][] = [
  [8, 1], [10, 1.25], [10, 1], [12, 1.5], [12, 1.25], [14, 1.5], [16, 1.5], [18, 1.5], [20, 1.5], [20, 1], [24, 2], [30, 2],
]

export const THREADS: Thread[] = [
  ...coarse.map(([name, major, pitch, tapDrill]) => ({ name, major, pitch, tapDrill })),
  ...fine.map(([major, pitch]) => ({ name: `M${major}x${pitch}`, major, pitch, tapDrill: round1(major - pitch) })),
]

const BY_NAME = new Map(THREADS.map(t => [t.name, t]))

export const threadOf = (name: string | undefined | null): Thread | null => (name ? BY_NAME.get(name) ?? null : null)

/** The diameter a tapped hole is drilled to, or null for an unknown size */
export const tapDrillOf = (name: string | undefined | null): number | null => threadOf(name)?.tapDrill ?? null
