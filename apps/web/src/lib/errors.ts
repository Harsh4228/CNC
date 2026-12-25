// The one place that reads the API's error text out of a failed request (axios error carrying the server's
// AppError / validation answer). Screens show it in their toast; when the server sent none they show their own words.

interface ApiErrorShape {
  response?: { data?: { message?: string; errors?: { message?: string }[] } }
  message?: string
}

/** The server's message for a failed request, or undefined when it sent none */
export const apiMessage = (e: unknown): string | undefined => {
  const data = (e as ApiErrorShape | null | undefined)?.response?.data
  return data?.message || data?.errors?.[0]?.message || undefined
}

/**
 * The browser's own error texts ("Network Error", "Request failed with status code 500", "timeout of 30000ms
 * exceeded") in words anyone understands. Messages the app or the server wrote stay as they are.
 */
export function plainErrorText(text: string): string {
  if (/^network error$/i.test(text) || /failed to fetch|load failed|networkerror/i.test(text)) return 'Cannot reach the server — check the connection and try again'
  if (/^timeout of \d+ms exceeded$/i.test(text) || /timed? ?out/i.test(text)) return 'The server took too long to answer — please try again'
  if (/^canceled$/i.test(text)) return 'Stopped before it finished — please try again'
  const status = /status code (\d{3})/i.exec(text)?.[1]
  if (!status) return text
  const code = Number(status)
  if (code === 401) return 'Your sign-in has ended — please sign in again'
  if (code === 403) return 'You are not allowed to do this — ask your admin for access'
  if (code === 404) return 'Not found — it may have been removed. Refresh the page.'
  if (code === 409) return 'This clashes with a change someone else just made — refresh the page and try again'
  if (code === 413) return 'The file is too big'
  if (code === 429) return 'Too many tries in a short time — wait a moment and try again'
  if (code >= 500) return 'Something went wrong on our side — please try again. If it keeps happening, tell your admin.'
  return 'That did not work — please check what you entered and try again'
}

/** The server's message, else the error's own text in plain words (network failure, timeout), else undefined */
export const errorText = (e: unknown): string | undefined => {
  const own = (e as ApiErrorShape | null | undefined)?.message
  return apiMessage(e) ?? (own ? plainErrorText(own) : undefined)
}
