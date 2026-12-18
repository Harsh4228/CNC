# UI guide - how every screen is built

Read with `CONSTITUTION.md` (UI rules). Components live in `apps/web/src/components/shared` and `components/ui`.

## Scales
- **Spacing**: 4 / 8 px steps only (`1, 2, 3, 4, 5, 6, 8`). Between sections `space-y-5` or `gap-5`; inside cards `p-5`; between a label and its control `space-y-1`.
- **Type**: page title `text-xl font-semibold` (PageHeader only) - section title `text-base font-semibold` (SectionCard) - body `text-sm` - caption `text-xs text-muted-foreground`. Do not use sizes below 12 px for anything a person must read.
- **Colour**: one accent (navy `primary`) plus neutrals. Status colours (green success, amber warning, red danger, blue info) only for state, never decoration. Use `Badge` variants or `StatusBadge`.
- **Width**: pages sit inside a 1600 px centred column (AppLayout). Do not add your own `max-w` wider than that.

## Page layout
`PageHeader` (title, one-sentence description, at most one primary action) then sections made of `SectionCard`. No card inside a card. Use whitespace, not borders, to separate groups.

## Buttons
One **primary** (filled) per view. Secondary = `outline`. Quiet actions = `ghost`. Delete/irreversible = `destructive`, always behind `ConfirmDialog`. An action appears once per screen. More than three buttons in a row: move the rest into a dropdown menu.

## Tables (`DataTable`)
Toolbar: search + filters + at most one primary action. Header sticky, row hover, numbers right-aligned and `tabular-nums`, pagination at the bottom. Long text truncates with `title`; every cell has `min-w-0`.

## Forms (`FormField`)
Label above the control, hint below, inline error under the field. Two columns from `lg`, one below. Long forms: action bar at the bottom with Save (primary) and Cancel (outline). Put long help in `InfoHint`, not on screen.

## Steps and tabs
- `Stepper` for a guided sequence (labels truncate to 10 rem with a tooltip, the row scrolls on narrow screens).
- `Tabs` for sibling views; max about 6, labels short (one or two words). Triggers truncate at 16 rem.

## States
- Loading: `Skeleton` shaped like the content (not a lone spinner for lists).
- Empty: `EmptyState` = icon + one sentence + one action.
- Error: short sentence of what failed + "Try again" button.
- Success/failure feedback: toast; field errors inline.

## Never overflow
Every flex/grid child that holds text gets `min-w-0`; one-line text `truncate` with `title`; labels that must be read `break-words`; buttons keep `whitespace-nowrap` and the row around them `flex-wrap`.

## Key quantities
Use `StatTile` (label above, big number, optional unit and tone) in a grid of 2 / 3 / 4 columns - never 8 across.
