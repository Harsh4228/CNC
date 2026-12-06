// Someone signs in as this operator on another tablet: this screen asks Allow / Deny. Allow signs this screen out
// (the other one goes on); Deny keeps this one and refuses the other. No answer: the other one signs in after a minute.
import { useCallback, useEffect, useState } from 'react'
import { useLiveEvents } from '@/lib/live'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { authApi } from '@/lib/api'

export interface TakeoverRequest { requestId: string; machineName: string; expiresInSec: number }

export function LoginTakeoverPrompt({ request, onDone }: { request: TakeoverRequest | null; onDone: () => void }) {
  const [left, setLeft] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!request) return
    setLeft(request.expiresInSec)
    const t = setInterval(() => setLeft((s) => { if (s <= 1) { clearInterval(t); onDone() } return s - 1 }), 1000)
    return () => clearInterval(t)
  }, [request, onDone])
  const answer = async (allow: boolean) => {
    if (!request) return
    setBusy(true)
    try {
      await authApi.answerTakeover(request.requestId, allow)
      if (!allow) toast({ title: 'Sign-in on the other screen refused' })
      // Allow: this session ends — the app signs out on its own (session ended elsewhere)
    } catch { /* already answered / ran out */ }
    setBusy(false)
    onDone()
  }
  return (
    <Modal open={!!request} onOpenChange={(o) => { if (!o) void answer(false) }} title="Someone wants to sign in as you"
      description={request ? `On ${request.machineName}. Allow it? This screen will sign out.` : ''}
      footer={<>
        <Button variant="outline" size="lg" disabled={busy} onClick={() => void answer(false)}>Deny</Button>
        <Button size="lg" disabled={busy} onClick={() => void answer(true)}>Allow — sign me out here</Button>
      </>}>
      <p className="text-sm text-muted-foreground">No answer in <b className="text-foreground">{left} s</b>: the other screen signs in and this one signs out.</p>
    </Modal>
  )
}

/** On every screen of a signed-in user: listens for sign-ins elsewhere and asks (RootLayout) */
export function LoginTakeoverListener() {
  const [request, setRequest] = useState<TakeoverRequest | null>(null)
  useLiveEvents(['login-takeover-request'], (_e, d) => {
    if (d.requestId) setRequest({ requestId: d.requestId, machineName: d.machineName ?? 'another screen', expiresInSec: d.expiresInSec ?? 60 })
  })
  const done = useCallback(() => setRequest(null), [])
  return <LoginTakeoverPrompt request={request} onDone={done} />
}
