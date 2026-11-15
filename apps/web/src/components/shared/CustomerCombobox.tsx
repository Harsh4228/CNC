import { masterApi } from '@/lib/api'
import { RemoteCombobox, type RemoteComboboxProps } from './RemoteCombobox'

/** Customer picker. `addNew` (data-entry fields): "Add new customer" popup, "/new" in the search, "+" beside it. */
export function CustomerCombobox({ placeholder = 'Select customer...', ...props }: RemoteComboboxProps & { onChange: (customerId: string) => void }) {
  return (
    <RemoteCombobox
      {...props}
      placeholder={placeholder}
      entity="customer"
      queryKey={['customers-combo']}
      fetchList={(search) => masterApi.getCustomers({ search, pageSize: 30, isActive: true })}
      fetchOne={(id) => masterApi.getCustomer(id)}
      labelOf={(c) => `${c.name} (${c.code})`}
      subOf={(c) => `${c.code}${c.phone ? ` • ${c.phone}` : ''}`}
      searchPlaceholder="Search by name or code..."
      emptyText="No customers found"
      width={340}
    />
  )
}
