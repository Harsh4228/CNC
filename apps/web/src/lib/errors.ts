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

/** The server's message, else the error's own text (network failure, timeout), else undefined */
export const errorText = (e: unknown): string | undefined =>
  apiMessage(e) ?? ((e as ApiErrorShape | null | undefined)?.message || undefined)
