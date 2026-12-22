// Engineering module: the item needs an approved primary drawing (its current revision).
import { db } from '@/config/database'
import { findPrimaryRevision } from '@/modules/engineering/drawingLinks'
import type { ItemModule } from './collect'

export const drawingModule: ItemModule = {
  key: 'drawing',
  label: 'Drawing',
  releaseBlockers: async (itemId) => {
    const primary = await findPrimaryRevision(db, itemId)
    if (!primary) return ['Add the primary drawing']
    if (!primary.approvedAt) return [`Approve drawing ${primary.drawingNo ?? ''} Rev ${primary.revision}`.replace('  ', ' ')]
    return []
  },
}
