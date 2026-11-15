import { masterApi } from '@/lib/api'
import { RemoteCombobox, type RemoteComboboxProps } from './RemoteCombobox'

/**
 * Material picker; onChange's second argument is the picked material row (unit, unitCost…), undefined when cleared.
 * `addNew` (data-entry fields): "Add new material" popup, "/new" in the search, "+" beside it — only for the shop's own
 * materials (customers' materials come in with job work).
 */
export function MaterialCombobox({ placeholder = 'Select material...', ownerType, selectedName, ...props }: RemoteComboboxProps & {
  selectedName?: string
  /** Only the shop's own materials (OWN) or only customers' (CUSTOMER) */
  ownerType?: 'OWN' | 'CUSTOMER'
}) {
  return (
    <RemoteCombobox
      {...props}
      placeholder={placeholder}
      selectedName={selectedName ?? (props.value ? `Material ${props.value.slice(0, 8)}…` : undefined)}
      entity={ownerType === 'CUSTOMER' ? null : 'material'}
      queryKey={['materials-combo', ownerType ?? 'ALL']}
      fetchList={(search) => masterApi.getMaterials({ search, pageSize: 50, isActive: true, ownerType })}
      labelOf={(m) => `${m.name} (${m.code})`}
      subOf={(m) => [m.code, m.materialType, m.unit].filter(Boolean).join(' • ')}
      searchPlaceholder="Search by name or code..."
      emptyText="No materials found"
    />
  )
}
