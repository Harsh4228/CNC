# Shared data tables

Use `DataTable` from `apps/web/src/components/shared/DataTable.tsx` for interactive
record lists and read-only detail tables. Keep print layouts and specialized
editable grids separate.

The migration covers 136 table instances across 91 consumer files. Remaining
native tables are print documents and specialized editable grids (including
dimension/routing editors, machine costs, shop costs, drawing conflicts, and the
piece matrix). Tools and Cutting Inserts are full-width local tables (the whole
catalogue is loaded); a row opens the record's form on its own page.

## Columns and local data

Pass typed TanStack `ColumnDef<Row>[]` to preserve existing cells and actions.
Omitting `columns` generates columns from the first record's scalar properties;
explicit columns are preferred for business screens, empty lists, labels, and
permissions.

```tsx
<DataTable
  tableId="parts"
  columns={columns}
  data={parts}
  isLoading={isLoading}
  error={error?.message}
  onRetry={() => refetch()}
/>
```

The table provides one global search, ascending/descending header sorting,
Shift-click multi-column sorting, page sizes 10/20/50/100 (default 20), totals,
CSV export, sticky headers, and column visibility, order, and resizing controls.
There are no per-column search fields or filter rows.

Local tables search, sort, paginate, and export the entire supplied array.
Do not pass only one server page as if it were a complete local dataset.

Columns use proportional widths to fill their container. Cells wrap long values;
very wide tables retain local horizontal scrolling rather than stretching the
page. Empty messages stay centered in the visible table area, including with
the sidebar open. Column resize handles also support arrow keys and double-click reset.
The Columns menu provides keyboard-accessible reorder buttons.

Give each logical table a stable, unique `tableId` to remember its page size,
column visibility, order, and relative widths in browser storage. Search and
sorting are not persisted. Storage failures are reported through notifications.

For computed accessors, set `id` explicitly. Column metadata can set:

- `label`: accessible label and CSV heading when `header` is not a string.
- `filterType`: `text`, `select`, `number`, or `date`, to specify value comparison
  semantics for local sorting. This does not add a filter input.
- `csvValue(row, value)`: plain export value for a formatted/computed cell.

Action-only columns without accessors are excluded from CSV. Formula-like text
is escaped to prevent spreadsheet formula execution.

## Server lists

Use `useTableQuery(tableId)` from `apps/web/src/hooks/useTableQuery.ts`.
Include `queryKey` in the query key, send `params` to the list endpoint, and
spread `tableProps` onto the table. Reset the page when external business filters
change.

```tsx
const tableQuery = useTableQuery('parts')
const query = useQuery({
  queryKey: ['parts', ...tableQuery.queryKey],
  queryFn: () => listParts(tableQuery.params),
})

<DataTable
  {...tableQuery.tableProps}
  columns={columns}
  data={query.data?.items ?? []}
  isLoading={query.isLoading}
  error={query.error?.message}
  onRetry={() => query.refetch()}
  capabilities={query.data?.tableCapabilities}
  pagination={query.data && {
    page: query.data.page,
    limit: query.data.pageSize,
    total: query.data.total,
    totalPages: query.data.totalPages,
  }}
  onExport={() => tableQuery.exportAll((params) => listParts(params))}
/>
```

Adapt the example to the API client's response envelope and preserve external
filters in both the list request and the export callback.

`tableQuery` is a JSON query parameter containing `search`, ordered `sorting`
entries (`id`, `desc`), and optional validated `filters`. `page`, `pageSize`, and
the legacy `search` alias are sent separately. The shared UI currently exposes
only global search and header sorting.

Server sorting is enabled only for IDs advertised by
`tableCapabilities.columns`; `tableCapabilities.search` controls search support.
The backend must apply the query before pagination and use the same predicates
for rows and counts. Never sort or filter a server page locally.

The supported API route/field inventory and exclusions are documented in
[`apps/api/docs/table-query.md`](../apps/api/docs/table-query.md). Complete-array
lookups and reports use local table operations without sending `tableQuery`.
Scrap by Sales Order retains its legacy server pagination/search; its aggregate
endpoint does not support table queries, so header sorting and CSV export are
not enabled there.

Server CSV requires an explicit `onExport` callback. `exportAll` fetches every
matching page using the current search/sort query. It cancels with an explicit
error if counts change, records are missing, or record IDs repeat. It does not
silently export only the visible page.

## Row interaction

`onRowClick` supports pointer and keyboard activation. Nested links, buttons,
fields, and menu items do not activate row navigation. Use `data-no-row-click`
for other interactive custom cells.

Selection is opt-in: pass both `enableRowSelection` and `onSelectionChange`.
Only use it where a screen already has supported bulk actions. The select-all
checkbox applies to the current page; changing search, sorting, or pagination
clears the selection.
