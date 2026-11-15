import { hrApi, masterApi } from '@/lib/api'
import { RemoteCombobox, type RemoteComboboxProps } from './RemoteCombobox'

/** Employee picker. `addNew` (data-entry fields): "Add new employee" popup (with their sign-in), "/new" in the search, "+". */
export function EmployeeCombobox({ placeholder = 'Select employee...', ...props }: RemoteComboboxProps & { onChange: (employeeId: string) => void }) {
  return (
    <RemoteCombobox
      {...props}
      placeholder={placeholder}
      entity="employee"
      queryKey={['employees-combo']}
      fetchList={(search) => masterApi.getEmployees({ search, pageSize: 50, isActive: true })}
      fetchOne={(id) => hrApi.getEmployee(id)}
      labelOf={(e) => `${e.name} (${e.code})`}
      subOf={(e) => [e.code, e.designation ?? e.department, e.phone].filter(Boolean).join(' • ')}
      searchPlaceholder="Search name, ID or mobile..."
      emptyText="No employees found"
      width={340}
    />
  )
}
