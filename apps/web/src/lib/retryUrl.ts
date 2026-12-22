/**
 * The address to load for the `attempt`-th try of a picture. A retry adds a changing query so the browser asks the
 * server again instead of showing the failed answer it remembers; the file server ignores the query.
 * Pictures chosen on this page (blob: addresses) have no server to ask and never get one.
 */
export function retryUrl(url: string, attempt: number): string {
  if (attempt <= 0 || url.startsWith('blob:') || url.startsWith('data:')) return url
  return `${url}${url.includes('?') ? '&' : '?'}r=${attempt}`
}

/** Does a retry need a fresh sign-in for files? (pictures from this page do not) */
export const needsServerRetry = (url: string): boolean => !url.startsWith('blob:') && !url.startsWith('data:')
