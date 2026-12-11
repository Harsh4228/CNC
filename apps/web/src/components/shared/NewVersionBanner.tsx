// A new version was deployed while this tab / tablet was open: it keeps running the old code until reloaded. The
// page's own script name changes with every build, so the page is read again now and then (and when the tab comes
// back) and compared with the script this tab runs. A banner offers Refresh — never an automatic reload (an operator
// may be in the middle of a job; the tablet's outbox also survives a reload, but the choice is theirs).
import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

const BUNDLE = /\/assets\/index-[A-Za-z0-9_-]+\.js/
const runningBundle = () => {
  const el = Array.from(document.scripts).find((s) => BUNDLE.test(s.src))
  return el ? (BUNDLE.exec(el.src)?.[0] ?? null) : null
}
const EVERY_MS = 10 * 60_000

export function NewVersionBanner() {
  const [stale, setStale] = useState(false)
  useEffect(() => {
    if (import.meta.env.DEV) return
    const mine = runningBundle()
    if (!mine) return
    let alive = true
    const check = async () => {
      try {
        const res = await fetch(`/index.html?v=${Date.now()}`, { cache: 'no-store' })
        if (!res.ok) return
        const latest = BUNDLE.exec(await res.text())?.[0]
        if (alive && latest && latest !== mine) setStale(true)
      } catch { /* offline: nothing to compare */ }
    }
    const timer = setInterval(() => { void check() }, EVERY_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') void check() }
    document.addEventListener('visibilitychange', onVisible)
    void check()
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [])
  if (!stale) return null
  return (
    <div role="status" className="fixed inset-x-0 bottom-3 z-[100] mx-auto flex w-fit max-w-[95vw] items-center gap-3 rounded-lg border border-primary/40 bg-card px-4 py-2 text-sm shadow-lg">
      <RefreshCw className="h-4 w-4 text-primary" />
      <span><b>A new version is ready.</b> Refresh to get it.</span>
      <Button size="sm" onClick={() => window.location.reload()}>Refresh now</Button>
      <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={() => setStale(false)}>Later</button>
    </div>
  )
}
