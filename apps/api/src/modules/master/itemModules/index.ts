// The parts of an item that must be in order before it can be released. Each part is a module with its own file:
// it says what still stops the release (empty = in order). A new feature that gates release adds one file here and one
// line to ITEM_MODULES — itemRelease.ts and the item page's "what stops release" list follow the list.
import type { ItemModule } from './collect'
import { drawingModule } from './drawing'
import { routingModule } from './routing'

export { collectReleaseBlockers, type ItemModule } from './collect'

/** In the order the work is done: drawing first, then the routing built from it */
export const ITEM_MODULES: readonly ItemModule[] = [drawingModule, routingModule]
