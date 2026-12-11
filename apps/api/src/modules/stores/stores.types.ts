// stores module types: transaction / row status types plus the lot column projections.
// Projections are runtime objects (Drizzle column refs), so this is a .ts file, not a .d.ts.
import { db } from '@/config/database'
import { materialLots, goodsReceipts } from '@/db/schema'

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
export type LotStatus = typeof materialLots.$inferSelect['status']

export type StockStatus = 'OUT' | 'OK'

export const lotColumns = {
  id: materialLots.id,
  lotNo: materialLots.lotNo,
  materialId: materialLots.materialId,
  qtyReceived: materialLots.qtyReceived,
  qtyAvailable: materialLots.qtyAvailable,
  unit: materialLots.unit,
  supplierLotNo: materialLots.supplierLotNo,
  certificateFile: materialLots.certificateFile,
  expiryDate: materialLots.expiryDate,
  storageLocation: materialLots.storageLocation,
  status: materialLots.status,
  barLengthMm: materialLots.barLengthMm,
  barsReceived: materialLots.barsReceived,
  barsAvailable: materialLots.barsAvailable,
  isRemnant: materialLots.isRemnant,
  grnNo: goodsReceipts.grnNo,
}

export const lotResult = {
  id: materialLots.id,
  lotNo: materialLots.lotNo,
  qtyAvailable: materialLots.qtyAvailable,
  status: materialLots.status,
}
