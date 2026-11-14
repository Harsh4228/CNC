import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ImagePlus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FormField } from '@/components/shared/FormField'
import { toast } from '@/components/ui/use-toast'
import { publicHttp } from '@/lib/company'
import { assetUrl, type Brand } from '@/lib/brand'
import { platformApi, errorMessage } from '@/lib/platformApi'

const MAX_BYTES = 1_000_000
const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']

/**
 * The product's own brand: its name and logo on the home page, sign-up, the main sign-in, this panel, e-mails and
 * authenticator apps. Each company sets its own logo in its Admin → Company settings and sees that inside its
 * workspace; a company without one sees its name.
 */
export default function Branding() {
  const qc = useQueryClient()
  const current = useQuery({ queryKey: ['brand', 'platform'], queryFn: () => publicHttp.get('/platform/public/branding').then((r) => r.data.data as Brand) })
  const [name, setName] = useState('')
  const [tagline, setTagline] = useState('')
  /** undefined = unchanged, null = remove, string = new data URL */
  const [logo, setLogo] = useState<string | null | undefined>(undefined)
  const file = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (current.data) { setName(current.data.name); setTagline(current.data.tagline ?? '') }
  }, [current.data])

  const save = useMutation({
    mutationFn: () => platformApi.saveBranding({ name: name.trim(), tagline: tagline.trim() || null, ...(logo !== undefined ? { logo } : {}) }),
    onSuccess: () => { setLogo(undefined); void qc.invalidateQueries({ queryKey: ['brand'] }); toast({ title: 'Branding saved', description: 'Every page shows it now.' }) },
    onError: (e) => toast({ title: 'Not saved', description: errorMessage(e), variant: 'destructive' }),
  })

  const pick = (f: File | undefined) => {
    if (!f) return
    if (!TYPES.includes(f.type)) { toast({ title: 'Use a PNG, JPG, WebP or SVG image', variant: 'destructive' }); return }
    if (f.size > MAX_BYTES) { toast({ title: 'The image is larger than 1 MB', variant: 'destructive' }); return }
    const reader = new FileReader()
    reader.onload = () => setLogo(String(reader.result))
    reader.readAsDataURL(f)
  }

  const preview = logo === undefined ? assetUrl(current.data?.logoUrl) : logo
  const dirty = logo !== undefined || (current.data && (name.trim() !== current.data.name || (tagline.trim() || null) !== (current.data.tagline ?? null)))

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Branding</h1>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your product</CardTitle>
          <CardDescription>
            Shown on the home page, company sign-up, the main sign-in page, this panel, e-mails and in authenticator apps.
            Companies show their own logo inside their workspace (they upload it in Admin → Company settings).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid max-w-2xl gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
            <FormField label="Product name" required hint="e.g. Cellbe MES">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
            </FormField>
            <FormField label="Tagline" hint="Optional — one short line under the name">
              <Input value={tagline} onChange={(e) => setTagline(e.target.value)} maxLength={160} />
            </FormField>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Logo</p>
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex h-20 w-48 items-center justify-center rounded-lg border bg-white p-2">
                  {preview
                    ? <img src={preview} alt="Logo preview" className="max-h-full max-w-full object-contain" />
                    : <span className="text-lg font-bold text-primary">{name || 'No logo'}</span>}
                </div>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={() => file.current?.click()}>
                    <ImagePlus className="mr-2 h-4 w-4" />{preview ? 'Change' : 'Upload'}
                  </Button>
                  {preview && (
                    <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setLogo(null)}>
                      <Trash2 className="mr-2 h-4 w-4" />Remove
                    </Button>
                  )}
                </div>
                <input ref={file} type="file" accept={TYPES.join(',')} className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
              </div>
              <p className="text-xs text-muted-foreground">PNG, JPG, WebP or SVG, up to 1 MB. A wide logo on a transparent background looks best. Without a logo the name is shown.</p>
            </div>
            <div><Button type="submit" disabled={!dirty || !name.trim() || save.isPending}>{save.isPending ? 'Saving…' : 'Save branding'}</Button></div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
