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
first/previous/next/last page controls, CSV export, sticky headers, and column
visibility, order, and resizing controls.
Sortable headers show a small ↑↓ pair right after the column name; the active direction turns navy (`text-primary`)
and the other fades.
## Filters button

Next to the search, every table has one **Filters** button (`FiltersButton` in `DataTableFilters.tsx`). It opens a
panel with a filter for each column the list can filter on; each change applies at once, the button shows how many
filters are on, the filters that are on show as chips under the toolbar (× takes one off), and **Clear filters** /
**Clear all** empty them. There are no per-column filter rows and no filter boxes above the table.

- **Date** columns: the date range (one box, "Any date", "This month", "01 Dec – 15 Dec", opening the quick ranges
  plus a From and a To calendar, `DateRangeField`), with "Which date" when the list has several. A day past the
  other bound cannot be picked; ranges include both days and use UTC for timestamps, matching the API.
- **Fixed lists** (status, type, priority…): a dropdown of the values. Server lists get them from the API (enum
  columns, `tableCapabilities.fields[id].options`); local lists from `meta.filterType: 'select'` and the values in
  the data, or `meta.filterOptions` to give them. Yes / No columns: Yes, No.
- **Numbers**: a From – To range. **Text** (server lists, plain text columns the API advertises): "contains".
- Which fields are offered: a server list only what the API advertises (`tableCapabilities.columns` and `fields`,
  with the API's kind); a column without an accessor, ids, the `actions` column, `enableColumnFilter: false`
  or `meta.filterable: false` are left out. A local list offers its date, number and select columns.
- **The page's own filters** (pickers the columns cannot give, e.g. vendor or customer on Goods Receipt) go inside
  the same panel: pass them as `filters={<>…</>}` with `filtersCount` (how many are on) and `onClearFilters`.
  Do not build a separate filter bar or status buttons above the table.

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
- `filterType`: `text`, `select`, `number`, or `date`: value comparison for local sorting, and which
  filter the Filters button offers for the column (see above).
- `filterOptions`: the values of a `select` filter; `filterable: false` keeps a column out of the Filters panel.
- `csvValue(row, value)`: plain export value for a formatted/computed cell.

Action-only columns without accessors are excluded from CSV. Formula-like text
is escaped to prevent spreadsheet formula execution.

## How the table looks (do not restyle it per page)

All of this lives in `DataTable.tsx`, `components/ui/table.tsx` and `index.css`. A page **never** adds its own colours,
borders or header styles to a table; change the shared component (and this document) instead.

- **Card**: the whole table (toolbar, table, footer) is a white card (`dt-shell` class: `rounded-xl border bg-card
  p-4 shadow`) on the page tint. Inside a `Card` (`.bg-card`) or a dialog (`[role=dialog]`) the shell turns flat by a
  rule in `index.css`, so there is never a card inside a card. Do not wrap a `DataTable` in another card to get a box.
- **Header**: light gray (`bg-muted`), dark text (`text-foreground/70`, 13 px semibold, sentence case), sticky.
- **Rows**: compact (`py-2`), thin dividers, hover tint; selected rows `bg-primary/10`.
- **Footer**: "Showing 1 to 20 of 45 records", then the **Records** page-size box and first / previous / current /
  next / last buttons (outlined with `border-primary/25`, current page solid `bg-primary`).
- **Colours** only through theme tokens (`primary`, `muted`, `muted-foreground`, `card`, `border`, `foreground`).
  Never hex values such as `#5d6eaa`: a hard-coded colour was tried once and removed because it broke the theme.

## Column widths (automatic — keep it that way)

`DataTable` sizes every column from its header AND its data (first 100 rows, `contentWidths` in `DataTable.tsx`):
- minimum = the longest word of the header and of the cells (no word ever breaks mid-way; capitals count wider);
- preferred = typical cell text on one line; a page's `size` is only a ceiling (an empty column shrinks to its
  header, a sparse one to its data);
- spare width goes to the text columns; when space is short they shrink back to their minimums first — a
  sideways scrollbar appears only when even the minimums do not fit;
- cell content that cannot wrap (buttons, chips, dates) is measured after drawing and its column widens to fit
  it, so buttons never spill out and push the table sideways;
- icon / action columns (no header text), the checkbox and pencil columns, and columns a person resized keep
  their width. A resize is remembered per table; "Reset columns" in the Columns menu clears it.
Do not set `size` just to make a column look wider — the data decides. Set `minSize` only for cells whose content
the raw value does not describe (e.g. an id shown as a name).

## Dropdowns inside the table

The table's own small dropdowns (Records, which date) use `TableSelect` in `DataTableFilters.tsx`, a thin
wrapper over `@/components/ui/select` (Radix): the open list is the app's themed list, not the browser's native one.
`prefix` puts a quiet label inside the box ("Records 20"). To add another table-level dropdown, use `TableSelect`;
never a native `<select>` (its open list cannot be styled and looks out of place).

Dropdowns in **forms** use `@/components/ui/select` (shadcn) through `FormField`; row action menus use
`@/components/ui/dropdown-menu` (see below).

## Edit button (pencil) and row actions

A list whose rows can be edited passes `onEdit`; the table then shows an **Action** column — always the last column — with a pencil
(`SquarePen`) button. `canEditRow` hides the pencil on rows that may not be edited (e.g. old versions).

```tsx
<DataTable
  {...tableQuery.tableProps}
  columns={columns}
  data={rows}
  onEdit={canEdit('master/routings') ? (r) => navigate(editUrl(`/master/routings/${r.id}`)) : undefined}
  canEditRow={(r) => r.isActive !== false}
/>
```

- Pass `onEdit` only when the user may edit (permission check on the page); otherwise pass `undefined` and the
  column disappears. The server still checks permission; the button is not security.
- **One button per action**: when a list has the pencil, its `⋯` row menu (`DropdownMenu` in an `id: 'actions'`
  column) must **not** also contain "Edit". The menu keeps the other actions (View, Deactivate, Reset PIN...).
- The `actions` column moves into the Action column right after the pencil. With only a `⋯` it needs nothing more;
  when it holds a wider button (e.g. Drawings' "Approve" beside the `⋯`), give it `meta: { actionsWidth: <px of
  those buttons> }`, so the Action column is made wide enough and the button does not spill over the next column.
- The pencil does not trigger `onRowClick` (buttons are excluded from row clicks).
- Lists wired today: Users, Vendors, Operations, Cost heads, Gauges, Routings, Employees, Drawings, Job work,
  Fixtures. Other lists open the record on row click and have no edit action in the list.

## Loading and reloading

- First load (no rows yet): `MachineLoader` inside the table area.
- Reload after sort / page / search / filter while rows are on screen: the rows **stay**, dimmed (`opacity-60`, not
  clickable), and a thin moving line (`dt-progress`, `index.css`) runs over the header until the new rows arrive.
  This is automatic: pass the query's `isLoading` as usual. Do not add your own spinner or `placeholderData` for
  this, and do not show the full-page loader for a re-sort.
- Errors still replace the table with the message and "Try again".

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
the legacy `search` alias are sent separately. The shared UI exposes global
search, header sorting, and the Filters button.

Server sorting and filters are enabled only for IDs advertised by
`tableCapabilities.columns`; `tableCapabilities.fields` gives each one's kind (`text`, `number`, `date`,
`boolean`) and an enum column's values, for the Filters panel; `tableCapabilities.search` controls search support.
The backend must apply the query before pagination and use the same predicates
for rows and counts. Server search is limited to 200 characters. Never sort or
filter a server page locally.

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
