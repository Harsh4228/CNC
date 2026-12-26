# UI guide - how every screen is built

Read with `CONSTITUTION.md` (UI rules). Components live in `apps/web/src/components/shared` and `components/ui`.

## Scales
- **Spacing**: 4 / 8 px steps only (`1, 2, 3, 4, 5, 6, 8`). Between sections `space-y-5` or `gap-5`; inside cards `p-5`; between a label and its control `space-y-1`.
- **Type**: page title `text-xl font-semibold` (PageHeader only) - section title `text-base font-semibold` (SectionCard) - body `text-sm` - caption `text-xs text-muted-foreground`. Do not use sizes below 12 px for anything a person must read.
- **Colour**: one accent (navy `primary`) plus neutrals. Status colours (green success, amber warning, red danger, blue info) only for state, never decoration. Use `Badge` variants or `StatusBadge`.
- **Width**: pages use the full width beside the sidebar on every screen size (AppLayout has no centred column). Do not
  cap a whole page with `max-w`; only a form or a block of reading text may be narrower (`max-w-3xl` …) to stay readable.

## Colours and surfaces (theme tokens in `apps/web/src/index.css`)
- The page canvas is a soft blue-grey (`--page`, used by `AppLayout` as `bg-[hsl(var(--page))]`); content sits on
  white cards (`--card`, `bg-card`). `DataTable` is already a card (see `docs/data-tables.md`).
- Secondary text is `text-muted-foreground` (`--muted-foreground`, a dark slate). It must stay readable:
  `tests/responsiveUi.test.tsx` checks it is at least 4.5 : 1 against background, card, muted and accent. Do not
  lighten it, and do not use `text-gray-400` / `opacity-50` text for things people must read.
- Use tokens (`primary`, `muted`, `card`, `border`, `foreground`, `muted-foreground`; status colours through `Badge` /
  `StatusBadge`). **Never** hard-code hex or Tailwind palette colours (`#5d6eaa`, `bg-indigo-600`) for UI chrome.
- A new colour is a new token in `:root` in `index.css` with a comment, not a one-off class.

## Page layout
`PageHeader` (title, one-sentence description, at most one primary action) then sections made of `SectionCard`. No card inside a card. Use whitespace, not borders, to separate groups.
Application, operator and portal layouts load only when their routes are opened.

## Buttons
One **primary** (filled) per view. Secondary = `outline`. Quiet actions = `ghost`. Delete/irreversible = `destructive`, always behind `ConfirmDialog`. An action appears once per screen. More than three buttons in a row: move the rest into a dropdown menu.

## Tables (`DataTable`)
Toolbar: search + filters + at most one primary action. Header sticky, row hover, numbers right-aligned and `tabular-nums`, pagination at the bottom. Long text truncates with `title`; every cell has `min-w-0`.

## Forms (`FormField`)
Label above the control, hint below, inline error under the field. Two columns from `lg`, one below. Long forms: action bar at the bottom with Save (primary) and Cancel (outline). Put long help in `InfoHint`, not on screen.

## Dates
- Date boxes: `DateInput` (`components/ui/date-input.tsx`) — never `<Input type="date">`.
- Today / default dates: `todayISO()`, `daysFromToday(n)`, `toLocalDay(date)`, `dateInputValue(stored)` from
  `lib/dates.ts`. Never `new Date().toISOString().slice(0, 10)`: that is the UTC day (yesterday before 05:30 IST).
- Showing a date to people: `formatDate` / `formatDateTime` (`lib/utils.ts`).

## Dropdowns
- In forms: `@/components/ui/select` (shadcn `Select`) inside `FormField`.
- Menus of actions (row `⋯`, toolbar overflow): `@/components/ui/dropdown-menu`.
- Table-level dropdowns (page size, which date, a select filter): `TableSelect` in `DataTableFilters.tsx` (wraps
  `ui/select`); the date range itself is one box with quick ranges and From / To calendars (`DateRangeField`).
- Table filters all live in the table's one **Filters** button (`docs/data-tables.md`, "Filters button"), never in a
  bar or status buttons above the table.
- No native `<select>` in new code: its open list is drawn by the browser and cannot follow the theme.

## App tabs (top tab bar) and sidebar
- `components/shared/AppTabs.tsx`: each opened screen is a tab in a gray track; the selected tab is a white card
  that slides (same motion as `ui/tabs`). "Close all" leaves one Dashboard tab; closed tabs are listed under
  "Closed tabs" (reopen, or "Clear list"). Ctrl + Shift + T reopens the last one.
- A tab is named from the page's `h1`. When the `h1` holds more than a plain title (labels + values), put
  `data-tab-title="..."` on an element of the page; e.g. `ItemDetail.tsx` gives `"GJ-1001 · test"`.
- `components/shared/Sidebar.tsx`: fold with the button, or drag the right edge. Dragging resizes it (200–400 px) and
  it stays at the width you let go at; dragged past 140 px it folds to icons (64 px); from icons, drag out to open.
  Double-click the edge: normal width (256). Sizes and the saved width: `sidebarSize.ts`. `AppLayout` publishes the
  width as `--sidebar-w`; the sidebar, top bar and page use `md:…-[var(--sidebar-w)]` — never fixed `ml-64` widths.
- Edit mode (`EditMode.tsx`, `editModeContext.ts`) uses the theme navy (`primary`) for its buttons, pill, line and
  editable-field tint — no hard-coded indigo.

## Steps and tabs
- `Stepper` for a guided sequence (labels truncate to 10 rem with a tooltip, the row scrolls on narrow screens).
- `Tabs` for sibling views; max about 6, labels short (one or two words). Triggers truncate at 16 rem.
- Detail-page tabs fill the available row and scroll horizontally on narrow screens. Tab panels and edit-mode
  controls use brief transitions that respect reduced-motion preferences.
- The selected tab highlight slides to its new position; page and panel transitions remain nearly opaque.

## States
- Loading: `Skeleton` shaped like the content (not a lone spinner for lists).
- Empty: `EmptyState` = icon + one sentence + one action.
- Error: short sentence of what failed + "Try again" button.
- Success/failure feedback: toast; field errors inline.

## Never overflow
Every flex/grid child that holds text gets `min-w-0`; one-line text `truncate` with `title`; labels that must be read `break-words`; buttons keep `whitespace-nowrap` and the row around them `flex-wrap`.

## Before you say a UI change is done (people and AI agents)
1. Use only components, props and tokens that exist: open the file and check (`DataTable` props are the
   `DataTableProps` interface in `DataTable.tsx`). Do not invent props, classes or helpers; if something is missing,
   add it to the shared component and document it here or in `docs/data-tables.md`.
2. Change the shared component, not one page, when the change is about how things look.
3. Run `cd apps/web && bun x tsc --noEmit -p . && bun x eslint src && bun test && bun x vite build`.
4. Look at the real screen in the browser (desktop and a narrow width), including empty, loading and error
   states. Say what you checked and what you did not.

## Key quantities
Use `StatTile` (label above, big number, optional unit and tone) in a grid of 2 / 3 / 4 columns - never 8 across.
