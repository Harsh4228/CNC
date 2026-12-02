import { masterApi } from '@/lib/api'
import { itemRefsText } from './ItemRefs'
import { RemoteCombobox, type RemoteComboboxProps } from './RemoteCombobox'

/**
 * Item picker; onChange's second argument is the picked item row (code, name, customerId…), undefined when cleared.
 * `addNew` (data-entry fields): "Add new item" popup, "/new" in the search, "+" beside it.
 */
export function ItemCombobox({ placeholder = 'Select item...', ...props }: RemoteComboboxProps) {
  return (
    <RemoteCombobox
      {...props}
      placeholder={placeholder}
      entity="item"
      queryKey={['items-combo']}
      fetchList={(search) => masterApi.getItems({ search, pageSize: 30, isActive: true })}
      fetchOne={(id) => masterApi.getItem(id)}
      labelOf={(i) => `${i.name} (${i.code})`}
      subOf={(i) => [itemRefsText(i), i.materialSpec].filter(Boolean).join(' · ')}
      searchPlaceholder="Search by name, part code or customer part code..."
      emptyText="No items found"
    />
  )
}
