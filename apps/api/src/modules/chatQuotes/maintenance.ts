// Step 8 — keeping chat quotations healthy: files of lost / withdrawn requests removed after 180 days
// (docs/chat-quotes.md). TODO(step 8)

/** Daily, every company with chat quotations. Returns a function that stops it. */
export const startChatQuoteCleanup = (): (() => void) => () => {}
