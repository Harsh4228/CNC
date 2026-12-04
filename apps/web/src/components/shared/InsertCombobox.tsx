import { masterApi } from '@/lib/api'
import { insertLabel } from '@/lib/toolCost'
import { stockText } from '@/lib/toolingStock'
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
      labelOf={(i) => insertLabel(i)}
      subOf={(i) => [i.material, i.make, stockText(i.currentStock), i.code].filter(Boolean).join(' • ')}
      searchPlaceholder="Search code, size, company..."
      emptyText="No inserts found"
      width={360}
    />
  )
}
