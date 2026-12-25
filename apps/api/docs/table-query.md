# Global table queries

The endpoints below accept an optional URL-encoded `tableQuery` JSON parameter:

```json
{
  "sorting": [{"id": "name", "desc": false}],
  "filters": [{"id": "name", "type": "text", "value": "steel"}],
  "search": ""
}
```

Send all three properties, using empty arrays/string when unused. `page`, `pageSize`,
and the legacy `limit` alias remain separate query parameters (maximum size 500).
Existing endpoint-specific filters continue to apply. Without `tableQuery`, existing
query behavior and response shapes are unchanged except for additive capabilities.
When both global search aliases are supplied, a nonempty `tableQuery.search` takes
precedence over legacy `search` so the same search is not applied twice.

Sorting is SQL multi-sort, in the requested precedence, followed by the primary ID
as a deterministic tie breaker. With no requested keys, the endpoint's usual order
is used, then ID. Filtering and search run before pagination, and the same predicate
is applied to the count query. Existing authorization, row scopes, and redaction
remain in effect. There is no page-local sorting or unbounded table-query fetch.
Legacy summary/chart blocks retain their endpoint-specific scope.

Filters are ANDed. Text means case-insensitive literal substring (`%`, `_`, and
backslash are escaped). Select means exact value. Numeric/date bounds are inclusive;
an empty `value` with nonempty `to` selects an upper-only range. An ISO calendar-date
upper bound includes the entire UTC day (`<` next midnight); a timestamp upper bound
is inclusive. Bounds are validated, including finite numbers, real ISO dates, range
ordering, and type compatibility. Numeric SQL columns stored as strings are numeric,
not lexicographic. General search ORs case-insensitive substrings across the permitted
text/enum/UUID columns; it does not search numeric, boolean, or date columns.

Successful paginated responses add `data.tableCapabilities`:

```json
{"columns": ["id", "name", "status"], "search": true,
 "fields": {"id": {"type": "text"}, "name": {"type": "text"}, "status": {"type": "text", "options": ["OPEN", "CLOSED"]}}}
```

`fields` gives each advertised column's kind (`text`, `number`, `date`, `boolean`) and, for an enum column, its
values; the web table's Filters button builds its panel from it.

Only these IDs can be sorted/filtered. Nested accessor IDs such as `customer.name`
are literal capability IDs, mapped to reviewed SQL expressions, not dynamic SQL paths.
Do not assume every displayed/computed field is supported. Secret/role-redacted
fields are not queryable, even by privileged callers, unless explicitly listed below.
Malformed JSON, unsupported keys/types/IDs/routes, duplicate sorting IDs, excessive
query sizes, and invalid bounds return HTTP 422 rather than silently ignoring a query.
Limits: 32,000 JSON characters, 12 sorting keys, 30 filters, 500 characters per filter
value, 200 search characters. Requests to unsupported internal routes are rejected
before the legacy controller executes.

## Exact supported route/field inventory

Paths are relative to the API version prefix. All listed fields support sorting and
the compatible filter types. All these endpoints advertise `search: true`.
No field not listed is advertised. Aliases in a row share the same implementation.

| GET path | Allowed field IDs |
| --- | --- |
| `/admin/audit-logs` | id, userId, action, entityType, entityId, ipAddress, createdAt |
| `/admin/users`, `/auth/users` | id, email, username, role, isActive, createdAt, employeeId, mustChangePassword, name |
| `/master/customers` | id, code, name, contactPerson, phone, email, address, city, state, gstNumber, creditTermsDays, notes, isActive |
| `/master/vendors` | id, code, name, contactPerson, phone, email, address, gstNumber, vendorType, rating, leadTimeDays, paymentTerms, isActive |
| `/master/employees`, `/hr/employees` | id, code, name, department, designation, shiftId, phone, email, dateOfJoining, isActive |
| `/master/machines` | id, code, name, machineType, controlType, manufacturer, location, currentStatus, isActive |
| `/master/items` | id, code, name, category, drawingNo, materialSpec, unit, customerId, isActive, customerPartNo, status, itemType, handlingCharge |
| `/master/cost-heads` | id, code, name, category, basis, defaultAmount, description, isActive |
| `/master/operations` | id, code, name, description, operationType, isActive |
| `/master/routings` | id, itemId, isActive, approvedBy, approvedAt, drawingRevisionId, needsReview, createdAt, updatedAt |
| `/master/materials` | id, code, name, materialType, unit, ownerType, weightPerPieceKg, scrapTypeId, isActive |
| `/master/tools` | id, code, name, toolType, specification, lifeUnit, totalLife, currentLifeRemaining, cuttingEdges, isConsumable, isActive |
| `/master/gauges` | id, code, name, gaugeType, rangeMin, rangeMax, leastCount, calibrationFrequencyDays, lastCalibratedAt, nextCalibrationDue, calibrationStatus, storageLocation, certificateNo, isActive |
| `/master/cutting-inserts` | id, code, name, shape, inscribedCircleMm, thicknessMm, cornerRadiusMm, cuttingEdges, grade, coating, material, vendorId, pricePerInsert, piecesPerEdge, currentStock, minStockQty, notes, isActive, createdAt, updatedAt |
| `/sales/rfq` | id, rfqNo, customerId, receivedDate, requiredBy, status, createdAt, customer.name, customer.code |
| `/sales/quotations` | id, quotNo, rfqId, customerId, validUntil, revisionNo, totalAmount, createdAt, status, customer.name, customer.code |
| `/sales/orders` | id, soNo, customerId, quotationId, customerPoNo, soDate, deliveryDate, status, createdAt, customer.name, customer.code |
| `/sales/complaints` | id, complaintNo, customerId, soId, complaintDate, description, severity, status, customer.name, customer.code |
| `/production/work-orders` | id, woNo, soId, soItemId, qty, qtyCompleted, qtyRejected, startDate, dueDate, priority, status, itemName, itemCode, item.name, item.code |
| `/production/job-cards` | id, jcNo, woId, status, sequence, plannedQty, goodQty, rejectQty, startedAt, completedAt |
| `/stores/stock` | code, name, materialType, unit, weightPerPieceKg |
| `/stores/lots` | id, lotNo, materialId, qtyReceived, qtyAvailable, unit, supplierLotNo, expiryDate, storageLocation, status |
| `/stores/lots/:id/pieces` | id, pieceNo, sequence, status, jobCardId, processedAt, rejectReason |
| `/stores/ledger` | id, txnType, qty, referenceId, referenceType, txnDate, balanceAfter, notes |
| `/stores/issuance` | id, issueNo, jobCardId, materialId, qtyIssued, issuedAt |
| `/stores/material-requests` | id, requestNo, status, reason, notes, qtyRequested, qtyIssued, requestedAt, decidedAt, decisionNote, taskId, jobCardId, woId |
| `/stores/item-receipts` | id, receiptNo, source, challanNo, challanDate, vehicleNo, createdAt |
| `/stores/item-lots` | id, lotNo, itemId, ownerType, customerId, qtyReceived, qtyAvailable, status, storageLocation, createdAt |
| `/stores/item-stock-ledger` | id, createdAt, txnType, qty, balanceAfter, ownerType, referenceType, referenceNo, challanNo, notes, itemId |
| `/procurement/purchase-orders` | id, poNo, vendorId, poType, status, poDate, expectedDelivery, totalAmount |
| `/procurement/grn` | id, grnNo, source, poId, receivedDate, vehicleNo, challanNo, challanDate, notes, createdAt |
| `/quality/inspections` | id, inspectionNo, jobCardId, inspectionType, inspectorId, status, inspectedAt, notes, jcNo |
| `/quality/ncr` | id, ncrNo, jobCardId, inspectionId, qty, description, disposition, dispositionAt, capaId, createdAt, jcNo, status |
| `/quality/capa` | id, capaNo, ncrId, rootCause, correctiveAction, preventiveAction, responsiblePersonId, dueDate, status, closedAt, createdAt, ncrNo |
| `/quality/setting-approvals` | id, approvalNo, itemCode, itemName, date, status, createdAt |
| `/dispatch/notes`, `/dispatch/dispatch-notes` | id, dnNo, soId, customerId, dispatchDate, transporter, vehicleNo, lrNo, status, totalQty, createdAt, customer.name, salesOrder.soNo |
| `/dispatch/invoices` | id, invNo, soId, dnId, customerId, invoiceDate, dueDate, subtotal, taxAmount, discountAmount, totalAmount, paidAmount, status, createdAt, customer.name |
| `/finance/ar` | id, invNo, invoiceDate, dueDate, totalAmount, paidAmount, status, customerName, balanceDue |
| `/hr/productivity` | id, employeeId, workDate, goodQty, rejectQty, efficiencyPct, actualTimeMin |
| `/hr/incentives` | id, employeeId, periodFrom, periodTo, status, approvedBy, createdAt |
| `/hr/training`, `/hr/training-records` | id, employeeId, trainingType, topic, conductedBy, conductedAt, validUntil, certificatePath, employee.name, employee.code, employee.department |
| `/maintenance/tickets` | id, ticketNo, machineId, ticketType, reportedAt, priority, status, description, resolution, createdAt |
| `/maintenance/pm-schedules` | id, machineId, pmType, frequencyDays, lastDoneAt, nextDueAt, isActive |
| `/maintenance/spare-parts` | id, code, partNo, name, machineId, unit, quantity, minQuantity, storageLocation, supplier |
| `/safety/incidents` | id, incidentNo, incidentType, severity, description, occurredAt, machineId, employeeId, reportedBy, correctiveAction, status, closedAt, createdAt |
| `/safety/documents` | id, docType, docNo, title, filePath, validFrom, validUntil, issuedBy, notes, isActive, createdAt |
| `/scrap/ledger` | id, createdAt, txnType, source, qtyKg, balanceAfter, pieces, notes |
| `/scrap/sales` | id, saleNo, saleDate, buyerName, buyerPhone, vehicleNo, qtyKg, ratePerKg, amount, notes |
| `/toolroom/fixtures`, `/toolroom/fixture-assets` | id, code, name, assetType, ownership, customerId, currentLocation, status, lastUsedAt, nextMaintenanceDue, notes |
| `/toolroom/issues` | id, toolId, jobCardId, issuedTo, issuedQty, returnedQty, issuedAt, returnedAt, conditionOnReturn, toolCode, toolName, issuedToName |
| `/toolroom/gauge-issues` | id, gaugeId, jobCardId, inspectionId, issuedTo, issuedAt, returnedAt, purpose, gaugeCode, gaugeName |
| `/toolroom/calibration-logs` | id, gaugeId, calibrationDate, doneBy, certificateNo, validUntil, result, notes, gaugeCode, gaugeName |
| `/engineering/drawings` | id, itemId, drawingNo, title, drawingType, isPrimary, currentRevision, createdAt, item.name, item.code |
| `/engineering/nc-programs` | id, itemId, machineId, machineType, controller, routingOperationId, programNo, description, isActive, createdAt, item.name, item.code |
| `/engineering/ppap-documents` | id, itemId, customerId, docType, filePath, status, submittedAt, approvedAt, notes |

Quotation `status` uses the displayed effective status, including expiry; NCR `status`
uses the displayed OPEN/CLOSED value. AR `balanceDue` uses the SQL balance expression.

## Remaining limitations

All unlisted endpoints reject `tableQuery`. In particular:

- Legacy full-array lookups: master shifts/reject reasons/machine-type rates;
  toolroom tools/gauges and due-calibration/overdue views; quality first-piece approvals;
  finance shop costs; dispatch finished goods; scrap types/stock.
- Scrap per-order aggregation (`/scrap/orders`) still performs its existing aggregation
  and pagination outside SQL for legacy requests. It is explicitly **not** table-query
  capable and is rejected before that work when `tableQuery` is supplied.
- Nested detail/history lists, production task boards/pieces/lots, engineering
  dimensions/revisions/extraction/process plans, HR certifications, finance reports,
  dashboards, access/role metadata, shop-floor reports, and portal tables are not
  table-query endpoints.
- Computed totals/progress/expiry/maintenance states and joined names absent from the
  inventory are not queryable. For example, stock quantity aggregates, sales order
  quantity totals, and machine/operator names on maintenance lists are not advertised.
- Page-by-page exports can request size 500 with the same table query. Ordering is
  deterministic, but separate HTTP requests do not share a database snapshot; concurrent
  changes can still move records between pages.

To extend support, add explicit allowed columns/expressions, ensure their tables exist
in **both** page and count SQL, apply the same table predicate to both, wrap the default
order with `tq.orderBy`, preserve scopes/redaction, and register the route in
`middleware/tableQueryRoutes.ts`. Never advertise a field based on its displayed name
without implementing its SQL meaning.
