// Master Data first (auth depends on employees from master)
export * from './master.schema'

// Auth (depends on employees from master)
export * from './auth.schema'

// Engineering
export * from './engineering.schema'
export * from './ncProveOut.schema'

// Sales
export * from './sales.schema'

// Procurement
export * from './procurement.schema'

// Stores
export * from './stores.schema'
export * from './itemStock.schema'
export * from './scrap.schema'

// Production
export * from './production.schema'

// Shop Floor
export * from './shopfloor.schema'
export * from './toolChanges.schema'

// Quality
export * from './quality.schema'

// Tool Room
export * from './toolroom.schema'

// Maintenance
export * from './maintenance.schema'

// Dispatch
export * from './dispatch.schema'

// HR
export * from './hr.schema'

// Safety
export * from './safety.schema'

// System
export * from './system.schema'

// Quote items: quick rough quotations for leads
export * from './aiUsage.schema'
export * from './quickQuote.schema'

// Customer's material sent back to the customer (return challans)
export * from './materialReturn.schema'

// Piece traceability & operator time recording
export * from './traceability.schema'
export * from './stockCount.schema'

// Material requests from the shop floor (stores issues / rejects them)
export * from './materialRequests.schema'

// Machine connection: connector keys, latest machine state, state history
export * from './machineConnect.schema'

// GST credit notes (customers) and debit notes (vendors)
export * from './gstNotes.schema'

// Billing: credit a customer / vendor has with us and how it is used; vendor bills and payments
export * from './billing.schema'

// Job work: delivery challans for outsourced steps and what came back (ITC-04)
export * from './jobWork.schema'
// Machine state periods (from the connector's reports) and the rules on them
export * from './machineState.schema'
export * from './camTools.schema'
export * from './camFixtures.schema'
export * from './camMachines.schema'
export * from './camLists.schema'
export * from './camModelEdits.schema'
export * from './camSetupPositions.schema'
export * from './itemWorkspace.schema'
export * from './cadModel.schema'
// Chat quotations: the CellMate link, quote requests from chat, their files, outbox and messages (docs/chat-quotes.md)
export * from './chatQuotes.schema'
