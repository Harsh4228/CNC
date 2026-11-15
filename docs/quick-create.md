# Add new records from any picker ("/new")

When a person fills a form and the customer, vendor, item, machine… they need is not in the list yet, they add it
**without leaving the form**:

| How | What happens |
|---|---|
| Type `/new` in the picker's search box (or `/new Acme Castings`) and press **Enter** | A small popup opens with only the required fields; the typed name is already filled in |
| Search finds nothing | The list offers **Add "Acme Castings" as new customer** |
| Click **+ Add new …** at the bottom of the list, or the **+** beside the picker | Same popup, empty |

In the popup, **Enter saves**. The new record is chosen in the field the person came from, every list of that kind
refreshes, and a toast confirms it (for an employee, with their sign-in ID). **Full form** opens the complete page in a
new tab for details the quick form leaves out. People without permission to create that kind see no "Add new".

## Kinds that can be added (components/shared/quickCreate/entities.ts)

customer · vendor · item · material (own) · machine · operation · employee (with sign-in) · tool · cutting insert ·
gauge · cost head · scrap type · shift

Not from a picker (they need more than a few fields): sales orders (lines), drawings (file upload), job cards (from
work orders), customers' materials (come with job work).

## Where it is offered

Data-entry fields only — never report filters or the operator tablet.

- `CustomerCombobox`, `VendorCombobox`, `ItemCombobox`, `MachineCombobox`, `MaterialCombobox`, `EmployeeCombobox`
  with `addNew` (all built on `RemoteCombobox`)
- `SearchPicker` (components/production/board/pickers.tsx) and the routing `SearchPicker` with `createEntity="…"`
- `AddNewButton` / `WithAdd` open the same popup (pass `onCreated` to choose the new record)

## Rules for new code

1. A form field that picks a master record uses one of the pickers above with `addNew` / `createEntity`.
   Never a plain `<Select>` over master data, and never a "+" that leaves the page.
2. A new kind of master record: add it to `QUICK_ENTITIES` (only the fields its create route requires, its permission,
   its full form page, the words of its query keys), then use `createEntity` / a `RemoteCombobox` wrapper.
   `tests/quickCreate.test.ts` checks the registry.
3. Filters (reports, lists) leave `addNew` off.
