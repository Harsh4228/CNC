/**
 * "Details" tab of the item: the core fields (identity, customer, unit), the material and commercial groups, and the part's
 * photos. Read-only in view mode, the fields themselves in edit mode. The form lives in the item page (so unsaved edits
 * survive a tab change and one Save saves every tab); this component only draws it.
 */
import type { Control, FieldErrors, UseFormRegister, UseFormSetValue, UseFormWatch } from 'react-hook-form'
import { Controller } from 'react-hook-form'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { EDITABLE } from '@/components/shared/EditMode'
import { ItemPhotoPanel } from '@/components/master/ItemPhotos'
import { ITEM_UNITS } from '../ItemForm'
import { ItemExtraFields, DuplicateItemWarning, STOCK_SHAPE_LABEL, ScrapSummary, type DrawingWeight } from '../ItemExtraFields'
import { DrawingConflictsCard } from '../ItemQualityCards'
import type { ItemFormData } from './itemSchema'

export interface ItemFormApi {
  register: UseFormRegister<ItemFormData>
  control: Control<ItemFormData>
  watch: UseFormWatch<ItemFormData>
  setValue: UseFormSetValue<ItemFormData>
  errors: FieldErrors<ItemFormData>
}

interface Props {
  id: string
  /** The saved item as the API returns it */
  item: unknown
  editing: boolean
  form: ItemFormApi
  hasPrimaryDrawing: boolean
  drawingWeights: DrawingWeight[]
  canSeeCosts: boolean
  canEditPhotos: boolean
}

export function ItemDetailsTab({ id, item: itemRecord, editing, form, hasPrimaryDrawing, drawingWeights, canSeeCosts, canEditPhotos }: Props) {
  const item = itemRecord as Record<string, unknown> | undefined
  const { register, control, watch, setValue, errors } = form
  return (
    <>
    {id && <DrawingConflictsCard itemId={id} />}
    {/* Details beside the part's photos (large; added, made main and removed here) */}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>Item Details</CardTitle>
        {editing && <span className="text-xs text-indigo-700">Edit the fields below · saved with <b>Save</b> at the top</span>}
      </CardHeader>
      {editing ? (
        <CardContent>
          <form className="grid grid-cols-2 gap-4" onSubmit={e => e.preventDefault()}>
            <FormField label="Item type">
              <Input value={(item as any)?.itemType === 'JOB_WORK' ? 'Job work' : 'In-house'} disabled readOnly />
            </FormField>
            <FormField label="Product name" required error={errors.name?.message}>
              <Input {...register('name')} className={EDITABLE} />
            </FormField>
            <FormField label="Part code" hint="Fixed once the item is created">
              <Input value={(item as any)?.code ?? ''} disabled readOnly className="font-mono" />
            </FormField>
            <FormField label="Customer part code" hint="The customer's own part number" error={errors.customerPartNo?.message}>
              <Input {...register('customerPartNo')} placeholder="Customer's own number" className={EDITABLE} />
            </FormField>
            <FormField label="Drawing no." hint={hasPrimaryDrawing ? 'From the primary drawing — change it in the Drawings tab' : undefined} error={errors.drawingNo?.message}>
              {hasPrimaryDrawing
                ? <Input value={(item as any)?.drawingNo ?? ''} disabled readOnly className="font-mono" />
                : <Input {...register('drawingNo')} placeholder="Drawing number" className={`font-mono ${EDITABLE}`} />}
            </FormField>
            <FormField label="Customer" required={(item as any)?.itemType === 'JOB_WORK'} error={errors.customerId?.message}>
              <Controller
                name="customerId"
                control={control}
                render={({ field }) => (
                  <CustomerCombobox addNew value={field.value} onChange={field.onChange} placeholder={(item as any)?.itemType === 'JOB_WORK' ? 'Select the customer…' : 'Link to customer (optional)…'} />
                )}
              />
            </FormField>
            <FormField label="Unit" error={errors.unit?.message}>
              <Select value={watch('unit') || 'PCS'} onValueChange={(v) => setValue('unit', v, { shouldDirty: true })}>
                <SelectTrigger aria-label="Unit" className={EDITABLE}><SelectValue /></SelectTrigger>
                <SelectContent>{ITEM_UNITS.map((u) => <SelectItem key={u.code} value={u.code}>{u.code} — {u.label}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
            <FormField label="Material Spec" error={errors.materialSpec?.message}>
              <Input {...register('materialSpec')} placeholder="EN8 / SS304…" className={EDITABLE} />
            </FormField>
            <FormField label="Status" error={errors.isActive?.message}>
              <Controller
                name="isActive"
                control={control}
                render={({ field }) => (
                  <Select value={field.value ? 'true' : 'false'} onValueChange={v => field.onChange(v === 'true')}>
                    <SelectTrigger className={EDITABLE}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="true">Active</SelectItem>
                      <SelectItem value="false">Inactive</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
            <FormField label="Description" error={errors.description?.message} className="col-span-2">
              <Input {...register('description')} placeholder="Brief description…" className={EDITABLE} />
            </FormField>
            <ItemExtraFields register={register} watch={watch} setValue={setValue}
              rawMaterial={(item as any)?.rawMaterial} drawingWeights={drawingWeights} showCost={canSeeCosts}
              jobWork={(item as any)?.itemType === 'JOB_WORK'} />
            <DuplicateItemWarning customerPartNo={watch('customerPartNo')} excludeId={id} />
            <FormField label="Category" hint="Optional grouping, e.g. Shafts" error={errors.category?.message}>
              <Input {...register('category')} placeholder="MACHINED_PART" className={EDITABLE} />
            </FormField>
          </form>
        </CardContent>
      ) : (
      <CardContent className="grid grid-cols-2 gap-x-8 gap-y-4">
        <div>
          <p className="text-sm text-muted-foreground">Product name</p>
          <p className="font-medium">{(item as any)?.name}</p>
        </div>
        <div>
          <p className="text-sm text-muted-foreground">Item type</p>
          <p className="font-medium">{(item as any)?.itemType === 'JOB_WORK' ? 'Job work (customer-supplied material)' : 'In-house'}</p>
        </div>
        <div>
          <p className="text-sm text-muted-foreground">Part code</p>
          <p className="font-mono font-medium">{(item as any)?.code}</p>
        </div>
        <div>
          <p className="text-sm text-muted-foreground">Customer part code</p>
          <p className="font-mono font-medium">{(item as any)?.customerPartNo || '-'}</p>
        </div>
        <div>
          <p className="text-sm text-muted-foreground">Drawing no.</p>
          <p className="font-mono font-medium">{(item as any)?.drawingNo || '-'}</p>
        </div>
        <div>
          <p className="text-sm text-muted-foreground">Customer</p>
          <p className="font-medium">{(item as any)?.customer?.name || '-'}</p>
        </div>
        <div>
          <p className="text-sm text-muted-foreground">Material Spec</p>
          <p>{(item as any)?.materialSpec || '-'}</p>
        </div>
        <div>
          <p className="text-sm text-muted-foreground">Unit</p>
          <p>{(item as any)?.unit}</p>
        </div>
        <div>
          <p className="text-sm text-muted-foreground">Starts from</p>
          <p>
            {{ BAR: 'Bar (cut in-house)', BOUGHT: 'We buy the item (from a vendor)', CUSTOMER: 'Customer sends the item' }[(item as any)?.startFrom as 'BAR'] ?? 'Not set'}
            {(item as any)?.startFrom === 'BOUGHT' && canSeeCosts && (
              <span className="text-muted-foreground"> · {(item as any)?.boughtPricePerPiece != null ? `₹${Number((item as any).boughtPricePerPiece).toFixed(2)} / pc` : 'no purchase price yet'}</span>
            )}
          </p>
        </div>
        {(item as any)?.itemType === 'JOB_WORK' && canSeeCosts && (
          <div>
            <p className="text-sm text-muted-foreground">Handling charge</p>
            <p>{(item as any)?.handlingCharge != null ? `₹${Number((item as any).handlingCharge).toFixed(2)} / pc` : '-'}</p>
          </div>
        )}
        <div>
          <p className="text-sm text-muted-foreground">Status</p>
          <StatusBadge status={(item as any)?.isActive ? 'ACTIVE' : 'INACTIVE'} />
        </div>
        <div className="col-span-2 grid grid-cols-2 gap-x-8 gap-y-3 rounded-md border bg-muted/20 p-3 md:grid-cols-4">
          <div>
            <p className="text-sm text-muted-foreground">{(item as any)?.startFrom === 'BAR' || !(item as any)?.startFrom ? 'Raw material' : 'Material grade'}</p>
            <p>{(item as any)?.rawMaterial ? `${(item as any).rawMaterial.name} (${(item as any).rawMaterial.code})` : '-'}</p>
            {(item as any)?.stockShape && (
              <p className="text-xs text-muted-foreground">
                {STOCK_SHAPE_LABEL[(item as any).stockShape as keyof typeof STOCK_SHAPE_LABEL] ?? (item as any).stockShape}
                {(item as any).stockSizeMm ? ` ${Number((item as any).stockSizeMm)}${(item as any).stockWidthMm ? ` × ${Number((item as any).stockWidthMm)}` : ''}` : ''}
                {(item as any).stockLengthMm ? ` × ${Number((item as any).stockLengthMm)} mm` : ''}
              </p>
            )}
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Input weight</p>
            <p>{(item as any)?.stockWeightKg ? `${Number((item as any).stockWeightKg)} kg/pc` : '-'}</p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Finish weight</p>
            <p>{(item as any)?.weightKg ? `${Number((item as any).weightKg)} kg/pc` : '-'}</p>
          </div>
          <div className="col-span-2 md:col-span-4">
            <ScrapSummary input={(item as any)?.stockWeightKg} finish={(item as any)?.weightKg}
              material={(item as any)?.rawMaterial} showValue={canSeeCosts} />
          </div>
        </div>
        {(item as any)?.description && (
          <div className="col-span-2">
            <p className="text-sm text-muted-foreground">Description</p>
            <p className="mt-1 text-sm">{(item as any).description}</p>
          </div>
        )}
        {(item as any)?.category && (
          <div>
            <p className="text-sm text-muted-foreground">Category</p>
            <p>{(item as any).category}</p>
          </div>
        )}
      </CardContent>
      )}
    </Card>
    {id && <ItemPhotoPanel itemId={id} canEdit={canEditPhotos} className="lg:sticky lg:top-20" />}
    </div>
    </>
  )
}
