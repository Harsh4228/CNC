import { useCallback, useMemo, useState } from 'react'
import {
  collectTableExport, initialTableQuery, tableRequestParams,
  type TableQueryState, type TableRequestParams,
} from '@/components/shared/tableQuery'

export function useTableQuery(tableId: string) {
  const [state, setState] = useState<TableQueryState>(initialTableQuery)
  const resetPage = useCallback(() => setState((current) => current.page === 1 ? current : { ...current, page: 1 }), [])
  const exportAll = useCallback(<T,>(
    fetchPage: (params: TableRequestParams) => Promise<{ items: T[]; total: number; totalPages?: number; pageSize?: number }>,
  ) => collectTableExport(state, fetchPage), [state])
  return useMemo(() => ({
    params: tableRequestParams(state),
    queryKey: [state],
    tableProps: { tableId, serverQuery: state, onQueryChange: setState },
    resetPage,
    exportAll,
  }), [tableId, state, resetPage, exportAll])
}
