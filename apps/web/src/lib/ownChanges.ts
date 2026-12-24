// After a change this tab made (a save, edit or delete that went through), the screens read their data again — a
// safety net, so a list never keeps showing old rows because one page forgot to refresh its own query. Other people's
// changes arrive through lib/live.ts. Quiet paths mirror the API's (middleware/liveChanges): sign-in traffic, machine
// signals and the operator's taps (those screens update themselves and must not jump under the operator's finger).
import { queryClient } from './queryClient'

const WRITES = new Set(['post', 'put', 'patch', 'delete'])
const QUIET = [
  /^\/auth\//, /^\/connector\//, /^\/machine-connect\/signals/, /^\/shopfloor\//, /^\/notifications/,
  /^\/engineering\/ai-/, /\/(preview|calculate[\w-]*|check[\w-]*|search|export[\w-]*|estimate[\w-]*|price)$/,
]

let timer: ReturnType<typeof setTimeout> | undefined

/** Called for every answered request: a successful write schedules one re-read of what is on screen (a burst gives one) */
export const noteOwnWrite = (method: string | undefined, url: string | undefined, status: number) => {
  if (!method || !url || !WRITES.has(method.toLowerCase()) || status < 200 || status >= 300) return
  const path = url.split('?')[0]
  if (QUIET.some((r) => r.test(path))) return
  clearTimeout(timer)
  timer = setTimeout(() => { void queryClient.invalidateQueries() }, 400)
}
