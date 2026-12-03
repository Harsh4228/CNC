import { gauges } from '@/db/schema'
import { gaugeCols, gaugeHolderCols } from '../master.types'
import { makeCrudController } from '../master.helpers'

export const gaugeController = makeCrudController({
  table: gauges,
  cols: gaugeCols,
  singularName: 'Instrument',
  readCols: gaugeHolderCols,
})
