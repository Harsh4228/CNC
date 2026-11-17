import { engineeringApi } from '@/lib/api'
import { RemoteCombobox, type RemoteComboboxProps } from './RemoteCombobox'

/**
 * Tool room fixture picker (setup plans). Fixtures are made and registered by the tool room (Tool Room → Fixtures),
 * so there is no "Add new" here.
 */
export function FixtureCombobox({ placeholder = 'Select fixture…', selectedName, ...props }: Omit<RemoteComboboxProps, 'addNew'> & { selectedName?: string }) {
  return (
    <RemoteCombobox
      {...props}
      placeholder={placeholder}
      entity={null}
      queryKey={['fixture-options']}
      fetchList={(search) => engineeringApi.getFixtureOptions(search)}
      labelOf={(f) => `${f.code} — ${f.name}`}
      subOf={(f) => `${String(f.assetType ?? '').toLowerCase()}${f.status && f.status !== 'AVAILABLE' ? ` • ${String(f.status).toLowerCase().replace('_', ' ')}` : ''}`}
      searchPlaceholder="Search by code or name…"
      emptyText="No fixtures found — the tool room registers them"
      selectedName={selectedName}
    />
  )
}
