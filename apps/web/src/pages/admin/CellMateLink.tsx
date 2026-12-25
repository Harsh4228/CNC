// Admin → CellMate: connect the company's CellMate chat app by QR code, like WhatsApp Web (docs/chat-quotes.md).
// Show QR → the CellMate admin scans it (Admin → Connect CNC MES) → both screens show 6 digits → type them here →
// connected. New QR code ends the old connection; Disconnect ends it now.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Link2Off, QrCode, RefreshCw, ShieldCheck } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { chatQuotesApi, type ChatLink } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { confirmAction } from '@/lib/confirmAction'
import { formatDateTime } from '@/lib/utils'

const secondsLeft = (until?: string | null) => (until ? Math.max(0, Math.round((new Date(until).getTime() - Date.now()) / 1000)) : 0)

export default function CellMateLink() {
  const qc = useQueryClient()
  const [qr, setQr] = useState<{ code: string; qrSvg: string } | null>(null)
  const [digits, setDigits] = useState('')
  const [, tick] = useState(0)

  const { data: link, isLoading, error, refetch } = useQuery<ChatLink>({
    queryKey: ['chat-link'],
    queryFn: chatQuotesApi.getLink,
    // While a QR code waits to be scanned / the code to be typed, watch for CellMate's answer
    refetchInterval: (q) => (q.state.data?.status === 'PENDING' || q.state.data?.status === 'SCANNED' ? 3000 : false),
  })
  const status = link?.status ?? 'NONE'
  const left = secondsLeft(link?.pairingExpiresAt)

  // The countdown under the QR code
  useEffect(() => {
    if (status !== 'PENDING') return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [status])
  useEffect(() => { if (status !== 'PENDING') setQr(null) }, [status])

  const done = (l: ChatLink) => { qc.setQueryData(['chat-link'], l); setDigits('') }
  const fail = (title: string) => (e: unknown) => toast({ title, description: apiMessage(e), variant: 'destructive' })

  const start = useMutation({
    mutationFn: chatQuotesApi.startPairing,
    onSuccess: (r) => { setQr({ code: r.code, qrSvg: r.qrSvg }); done(r.link) },
    onError: fail('Cannot make a QR code'),
  })
  const confirm = useMutation({
    mutationFn: () => chatQuotesApi.confirmLink(digits),
    onSuccess: (l) => { done(l); toast({ title: 'CellMate is connected', description: 'Its users with the Quotations right can now send quote requests.' }) },
    onError: fail('Not connected'),
  })
  const disconnect = useMutation({
    mutationFn: chatQuotesApi.disconnect,
    onSuccess: (l) => { done(l); setQr(null); toast({ title: 'Disconnected', description: 'CellMate can no longer send quote requests.' }) },
    onError: fail('Cannot disconnect'),
  })

  const newQr = async () => {
    if (status === 'ACTIVE' && !(await confirmAction(`Make a new QR code? The connection with ${link?.peerCompanyName ?? 'CellMate'} ends now, until the new code is scanned.`))) return
    start.mutate()
  }
  const askDisconnect = async () => {
    if (await confirmAction(`Disconnect ${link?.peerCompanyName ?? 'CellMate'}? Quote requests from chat stop until you connect again. Requests already received stay here.`)) disconnect.mutate()
  }
  const copy = async () => {
    if (!qr) return
    try {
      await navigator.clipboard.writeText(qr.code)
      toast({ title: 'Code copied', description: 'Paste it in CellMate on a computer: Admin → Connect CNC MES.' })
    } catch {
      toast({ title: 'Cannot copy', description: 'Select the code and copy it by hand.', variant: 'destructive' })
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="CellMate" description="Connect your CellMate chat app: its users send quote requests, quotations go back to the chat"
        breadcrumbs={[{ label: 'Admin' }, { label: 'CellMate' }]} />

      {isLoading && <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">Loading…</CardContent></Card>}
      {error && (
        <Card><CardContent className="flex items-center justify-between gap-4 py-6 text-sm">
          <span className="text-destructive">{apiMessage(error)}</span>
          <Button variant="outline" onClick={() => void refetch()}>Try again</Button>
        </CardContent></Card>
      )}

      {link && status === 'ACTIVE' && (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary" />Connected to {link.peerCompanyName}</CardTitle>
              <CardDescription>CellMate company code {link.peerCompany} · {link.peerUrl}</CardDescription>
            </div>
            <Badge>Connected</Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-muted-foreground">Connected</dt><dd className="font-medium">{formatDateTime(link.connectedAt)}</dd></div>
              <div><dt className="text-muted-foreground">Last call from CellMate</dt><dd className="font-medium">{link.lastUsedAt ? formatDateTime(link.lastUsedAt) : 'Not yet'}</dd></div>
              <div><dt className="text-muted-foreground">Security</dt><dd className="font-medium">Signed calls, keys stored encrypted</dd></div>
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => void newQr()} disabled={start.isPending}><RefreshCw className="mr-2 h-4 w-4" />New QR code</Button>
              <Button variant="outline" className="text-destructive" onClick={() => void askDisconnect()} disabled={disconnect.isPending}><Link2Off className="mr-2 h-4 w-4" />Disconnect</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {link && status === 'SCANNED' && (
        <Card>
          <CardHeader>
            <CardTitle>Check the code</CardTitle>
            <CardDescription>{link.peerCompanyName} ({link.peerCompany}) scanned the QR code. CellMate now shows 6 digits: type them here. Equal digits prove nobody is in between.</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); confirm.mutate() }}>
              <Input value={digits} onChange={(e) => setDigits(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code"
                placeholder="000000" aria-label="6-digit code from CellMate" className="w-40 text-center font-mono text-lg tracking-[0.3em]" autoFocus />
              <Button type="submit" disabled={digits.length !== 6 || confirm.isPending}>{confirm.isPending ? 'Connecting…' : 'Connect'}</Button>
              <Button type="button" variant="ghost" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>Cancel</Button>
            </form>
          </CardContent>
        </Card>
      )}

      {link && status === 'PENDING' && qr && left > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Scan with CellMate</CardTitle>
            <CardDescription>In CellMate (admin): Admin → Connect CNC MES → Scan QR code. On a computer, copy the code below and paste it there.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-6 sm:flex-row sm:items-start">
            <img src={`data:image/svg+xml;utf8,${encodeURIComponent(qr.qrSvg)}`} alt="QR code to connect CellMate" className="h-60 w-60 shrink-0 rounded-lg border" />
            <div className="min-w-0 space-y-3 text-sm">
              <p>Valid for <span className="font-semibold tabular-nums">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>, and only once.</p>
              <p className="break-all rounded-md bg-muted p-2 font-mono text-xs">{qr.code}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => void copy()}><Copy className="mr-2 h-4 w-4" />Copy code</Button>
                <Button variant="ghost" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>Cancel</Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {link && (status === 'NONE' || status === 'EXPIRED' || (status === 'PENDING' && (!qr || left === 0))) && (
        <Card>
          <CardHeader>
            <CardTitle>Not connected</CardTitle>
            <CardDescription>
              {status === 'EXPIRED' || (status === 'PENDING' && left === 0) ? 'The QR code ran out before it was scanned. ' : status === 'PENDING' ? 'A QR code was shown before but is not on this screen any more. ' : ''}
              Connect once and your CellMate users with the Quotations right can send quote requests (drawing, 3D model, quantities) from chat.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
              <li>Show the QR code here.</li>
              <li>The CellMate admin scans it: Admin → Connect CNC MES.</li>
              <li>Type the 6 digits CellMate shows. Done.</li>
            </ol>
            <Button onClick={() => void newQr()} disabled={start.isPending}><QrCode className="mr-2 h-4 w-4" />{start.isPending ? 'Making…' : 'Show QR code'}</Button>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
