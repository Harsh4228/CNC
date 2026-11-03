import { operations } from '@/db/schema'
import { operationCols } from '../master.types'
import { makeCrudController } from '../master.helpers'

export const operationController = makeCrudController({
  table: operations,
  cols: operationCols,
  singularName: 'Operation',
})
