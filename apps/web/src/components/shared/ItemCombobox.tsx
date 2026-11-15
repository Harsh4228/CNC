import { masterApi } from '@/lib/api'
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
      subOf={(i) => `${i.code}${i.drawingNo ? ` • Dwg: ${i.drawingNo}` : ''}${i.materialSpec ? ` • ${i.materialSpec}` : ''}`}
      searchPlaceholder="Search by name or part code..."
      emptyText="No items found"
    />
  )
}
