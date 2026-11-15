import { masterApi } from '@/lib/api'
import { RemoteCombobox, type RemoteComboboxProps } from './RemoteCombobox'

/** Vendor picker. `addNew` (data-entry fields): "Add new vendor" popup, "/new" in the search, "+" beside it. */
export function VendorCombobox({ placeholder = 'Select vendor...', ...props }: RemoteComboboxProps & { onChange: (vendorId: string) => void }) {
  return (
    <RemoteCombobox
      {...props}
      placeholder={placeholder}
      entity="vendor"
      queryKey={['vendors-combo']}
      fetchList={(search) => masterApi.getVendors({ search, pageSize: 50, isActive: true })}
      fetchOne={(id) => masterApi.getVendor(id)}
      labelOf={(v) => `${v.name} (${v.code})`}
      subOf={(v) => [v.code, v.vendorType, v.phone].filter(Boolean).join(' • ')}
      searchPlaceholder="Search by name or code..."
      emptyText="No vendors found"
    />
  )
}
