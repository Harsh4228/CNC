// The shape of an item module and how their answers are put together (pure: no database, so it is unit-tested).
export interface ItemModule {
  key: string
  /** Plain name, shown in messages */
  label: string
  /** What still stops the item from being released, in the shop's words (empty = this part is in order) */
  releaseBlockers: (itemId: string) => Promise<string[]>
}

/** Every module's blockers, in module order (the checks run together; the answer keeps the order) */
export const collectReleaseBlockers = async (modules: readonly ItemModule[], itemId: string): Promise<string[]> =>
  (await Promise.all(modules.map(m => m.releaseBlockers(itemId)))).flat()
