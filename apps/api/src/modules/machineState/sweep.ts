// Machine connection sweep (docs/machine-rules.md): every minute, for every company in turn, a machine that
// has been stopped too long with no reason gets downtime "Reason not given" (the tablet asks the operator), and an
// alarm that lasts too long raises a breakdown ticket — the limits are the company's (Admin → Settings).
// Same shape as production/timerJanitor.ts: one company at a time, each in its own database and try/catch.
//
// Start it once at boot: const stop = startSignalSweep(); call stop() on shutdown.
import { activeTenants } from '@/platform/registry'
import { runInTenant } from '@/platform/context'
import { sweepStops } from './machineState.service'

const SWEEP_MS = 60_000

/** Sweeps every minute (the first one a minute after start); never throws. Returns a function that stops it. */
export const startSignalSweep = (): (() => void) => {
  let running = false
  const sweep = async () => {
    if (running) return   // a slow sweep is not overtaken by the next one
    running = true
    try {
      for (const tenant of await activeTenants()) {
        if (!tenant.modules.has('machine_connect')) continue
        try {
          const r = await runInTenant(tenant, () => sweepStops())
          if (r.downtimesOpened || r.ticketsRaised) {
            console.log(`[machine-state] ${tenant.slug}: ${r.downtimesOpened} stop(s) need a reason, ${r.ticketsRaised} alarm ticket(s) raised`)
          }
        } catch (err) {
          console.error(`[machine-state] sweep of ${tenant.slug} failed:`, err)
        }
      }
    } catch (err) {
      console.error('[machine-state] listing companies failed:', err)
    } finally {
      running = false
    }
  }
  const timer = setInterval(() => { void sweep() }, SWEEP_MS)
  // Never keeps the process alive on its own (shutdown, tests)
  timer.unref?.()
  return () => clearInterval(timer)
}
