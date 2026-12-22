# Item master — structure and how to extend it

An item is the **finished part**. The item itself holds only what identifies it; everything else is an attachment that
points at the item by `itemId`, has its own tab, API folder and permission, and can be added or changed without touching
the rest.

## The three groups of item fields

The same three groups exist on the API (`modules/master/master.validation.ts`: `itemCoreFields`, `itemMaterialFields`,
`itemCommercialFields`) and on the web (`pages/master/itemDetail/itemSchema.ts`). The new-item form and the item page are
both built from them, so a field is added in one place per side.

| Group | Fields |
|---|---|
| Core | name, description, category, drawing no, unit, customer, customer part no, active |
| Material and stock | material spec, finish weight, stock shape and sizes, input weight, raw material, start from |
| Commercial | HSN, handling charge, bought price per piece |

The item type (in-house / job work), the code and the status (DRAFT / RELEASED) are fixed at creation or changed only by
release / un-release.

## Attachments (tabs of the item page)

The tab bar is a list: `pages/master/itemDetail/itemTabs.tsx` (`ITEM_TABS`). One entry = name, permission, whether it keeps
unsaved edits while hidden, what it draws. **A new part of the item adds one entry there; `ItemDetail.tsx` does not change.**
Register the new tab's permission in `permissions.ts` as for any screen (Constitution, Article 7).

## Release: what stops an item

`modules/master/itemModules/` — one file per module that gates release (`drawing.ts`, `routing.ts`), listed in
`ITEM_MODULES` (`index.ts`). Each says what still stops release in the shop's words; `releaseBlockers()` in `itemRelease.ts`
collects them in order. A new feature that must be in order before release adds one file and one line.
Not blocking (shown as warnings only): material and weights, programs, simulation, prove-out — see
`itemManufacturingStatus.ts`.

## The CAM workspace and the item's draft

The 3D / NC workspace (`modules/cam`, `pages/cam`) opens on a drawing revision's model. Its by-hand work is saved as **one
draft per item** on the server (`item_workspace_drafts`, `cam/camDraft.service.ts`, routes `GET / PUT / DELETE
/cam/items/:itemId/draft`, so the CAM module, feature and `cam.view` / `cam.use` permissions apply). The CAM page restores the
draft when it opens and saves it 1.5 s after each change (`pages/cam/useItemDraft.ts`); the item's Manufacturing tab shows it
(`ItemDraftBar`) with notes, Continue and Discard (discard is audited). The browser's own copy stays as a fallback.

- A draft never changes the item, routing or programs. The programs have their own versions and approvals.
- **Send to routing** is the existing `POST /cam/models/:revId/route`. It marks the routing as needing approval again, and
  now also records on the item's draft when and how many steps were sent.
- Starting points: the model already on the item (**Open**), or **Start a draft** before any model exists (notes only; it
  carries on when the model is added). There is no CAD modeller: a part is never drawn from nothing, only its model edits
  (stock, holes, pockets, fixtures — `docs/cam-model-edit.md`) and by-hand operations are made.

## Tests

`apps/api/tests/itemModules.test.ts` (release modules, draft request shape), `apps/web/src/lib/camDraft.test.ts`.
