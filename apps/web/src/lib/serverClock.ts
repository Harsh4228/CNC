// The server's clock on this device. Running timers start at server timestamps, so they count on server time —
// a tablet whose own clock is a few seconds off would otherwise show 00:00 for a while, or jump ahead.
// Every API answer carries X-Server-Time, stamped as the answer leaves the server (api app.ts); the quickest
// answer gives the best estimate.
import { useEffect, useState } from 'react'

/** Answers older than this are forgotten (device clocks drift / get stepped) */
const WINDOW_MS = 10 * 60_000
/** At most this many answers are kept — the worst one goes first, so a quick answer is not pushed out by slow ones */
const MAX_SAMPLES = 10
/**
 * An older answer counts as if its round trip were this share of its age longer: a fresh, fair answer eventually
 * beats an old quick one (drift), but a very slow answer (big body on weak Wi-Fi) never beats a recent quick one.
 */
const AGE_PENALTY = 0.01

type Sample = { rtt: number; at: number; offset: number }

let offset = 0
let samples: Sample[] = []

/** Lower is better: the round trip, plus the uncertainty an answer gains with age */
const score = (s: Sample, now: number) => s.rtt + Math.max(0, now - s.at) * AGE_PENALTY

/** One answer: the server's time in it, and when the request left / the answer arrived (device clock, ms) */
export const noteServerTime = (serverMs: number, sentAt: number, receivedAt: number) => {
  const rtt = receivedAt - sentAt
  if (!Number.isFinite(serverMs) || !Number.isFinite(rtt) || rtt < 0) return
  // Ages are measured against this answer (not Date.now()): one device clock for every sample.
  // An answer "from the future" (the clock was set back) does not survive either.
  const now = receivedAt
  samples = samples.filter((s) => now - s.at < WINDOW_MS && s.at <= now)
  // stamped when the answer left: only its trip back is missing (a few ms)
  samples.push({ rtt, at: receivedAt, offset: serverMs - receivedAt })
  if (samples.length > MAX_SAMPLES) {
    const worst = samples.reduce((w, s) => (score(s, now) > score(w, now) ? s : w))
    samples = samples.filter((s) => s !== worst)
  }
  offset = samples.reduce((b, s) => (score(s, now) < score(b, now) ? s : b)).offset
}

/** Now on the server's clock (ms) */
export const serverNow = () => Date.now() + offset

/**
 * Seconds since `startedAt` (server time), re-rendering just after each whole second. A plain 1-second interval
 * runs against the clock's own seconds and, when they line up, shows some seconds twice and skips others.
 */
export function useElapsedSec(startedAt: string | null | undefined): number {
  const parsed = startedAt ? new Date(startedAt).getTime() : null
  // An unparseable start time counts as "not started" — never a NaN timer or setTimeout(NaN)
  const start = parsed !== null && Number.isFinite(parsed) ? parsed : null
  const [, setTick] = useState(0)
  useEffect(() => {
    if (start === null) return
    let t: ReturnType<typeof setTimeout>
    const tick = () => {
      setTick((n) => n + 1)
      const intoSecond = (((serverNow() - start) % 1000) + 1000) % 1000
      t = setTimeout(tick, 1000 - intoSecond + 20)
    }
    tick()
    return () => clearTimeout(t)
  }, [start])
  return start === null ? 0 : Math.max(0, (serverNow() - start) / 1000)
}
