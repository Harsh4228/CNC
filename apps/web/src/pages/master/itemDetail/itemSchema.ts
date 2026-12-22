// The item's fields in the same three groups as the API (master.validation.ts): core, material and commercial. The new-item
// form and the item page both build their form from these, so a field is added in ONE place. Numbers stay text in the
// form; the API turns them into numbers.
import { z } from 'zod'

/** Core: what identifies the part */
export const itemCoreSchema = z.object({
  name: z.string().min(1, 'Required'),
  category: z.string().optional(),
  drawingNo: z.string().optional(),
  unit: z.string().default('PCS'),
  customerId: z.string().optional(),
  description: z.string().optional(),
  customerPartNo: z.string().optional(),
  isActive: z.boolean().default(true),
})

/** Material and stock: what the part is cut from and how much it weighs */
export const itemMaterialSchema = z.object({
  materialSpec: z.string().optional(),
  weightKg: z.string().optional(),
  stockShape: z.string().optional(),
  stockSizeMm: z.string().optional(),
  stockWidthMm: z.string().optional(),
  stockLengthMm: z.string().optional(),
  stockWeightKg: z.string().optional(),
  rawMaterialId: z.string().optional(),
  startFrom: z.string().optional(),
})

/** Commercial: what goes on the invoice and what the part costs to take in */
export const itemCommercialSchema = z.object({
  handlingCharge: z.string().optional(),
  hsnCode: z.string().optional(),
  boughtPricePerPiece: z.string().optional(),
})

/** The item page's form: the three groups together */
export const itemEditSchema = itemCoreSchema.merge(itemMaterialSchema).merge(itemCommercialSchema)
export type ItemFormData = z.infer<typeof itemEditSchema>
