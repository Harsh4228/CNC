// Shared by the Chat quotes list and detail pages.

/** "100 / 500 / 1,000" */
export const qtyText = (q: number[]) => q.map((n) => n.toLocaleString('en-IN')).join(' / ')
