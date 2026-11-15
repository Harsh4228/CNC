import { masterApi } from '@/lib/api'
import { RemoteCombobox, type RemoteComboboxProps } from './RemoteCombobox'

/** Machine picker. `addNew` (data-entry fields): "Add new machine" popup, "/new" in the search, "+" beside it. */
export function MachineCombobox({ placeholder = 'Select machine...', ...props }: RemoteComboboxProps & { onChange: (machineId: string) => void }) {
  return (
    <RemoteCombobox
      {...props}
      placeholder={placeholder}
      entity="machine"
      queryKey={['machines-combo']}
      fetchList={(search) => masterApi.getMachines({ search, pageSize: 50 })}
      fetchOne={(id) => masterApi.getMachine(id)}
      labelOf={(m) => `${m.name} (${m.code})`}
      subOf={(m) => `${m.code}${m.machineType ? ` • ${m.machineType}` : ''}`}
      searchPlaceholder="Search by name or code..."
      emptyText="No machines found"
      width={340}
    />
  )
}
