import { masterApi } from '@/lib/api'
import { RemoteCombobox, type RemoteComboboxProps } from './RemoteCombobox'

/** Cutting insert picker: code, size, material, company and what is on the shelf. */
export function InsertCombobox({ placeholder = 'Select insert...', ...props }: RemoteComboboxProps) {
  return (
    <RemoteCombobox
      {...props}
      placeholder={placeholder}
      entity={null}
      queryKey={['inserts-combo']}
      fetchList={(search) => masterApi.getCuttingInserts({ search, limit: 50 })}
      fetchOne={(id) => masterApi.getCuttingInsert(id)}
      labelOf={(i) => [i.code, i.size, i.material].filter(Boolean).join(' · ')}
      subOf={(i) => [i.make, `${i.currentStock ?? 0} in stock`].filter(Boolean).join(' • ')}
      searchPlaceholder="Search code, size, company..."
      emptyText="No inserts found"
      width={360}
    />
  )
}
