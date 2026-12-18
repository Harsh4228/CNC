import type { CamAssemblyChoice } from '@/lib/api'

/** Same part and the same fixtures, whatever the order */
export const sameChoice = (a: CamAssemblyChoice, b: CamAssemblyChoice) =>
  a.occurrence === b.occurrence && a.fixtures.length === b.fixtures.length && a.fixtures.every(f => b.fixtures.includes(f))
