// Admin → Settings: the one profile picture shown on every operator's badge (saved at once, not with "Save Settings").
import { useRef } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ImagePlus, Trash2, UserCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { adminApi } from '@/lib/api'
import { OperatorAvatar, useOperatorAvatar } from '@/components/shared/OperatorAvatar'

const MAX_MB = 2
const errOf = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Please try again'

export function OperatorAvatarCard() {
  const qc = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const { data: url, isLoading } = useOperatorAvatar()

  const save = useMutation({
    mutationFn: (f: File) => adminApi.uploadOperatorAvatar(f),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['operator-avatar'] })
      toast({ title: 'Profile picture saved', description: 'Every operator now sees it on their badge.' })
    },
    onError: (e) => toast({ title: 'Could not save the picture', description: errOf(e), variant: 'destructive' }),
  })
  const remove = useMutation({
    mutationFn: () => adminApi.removeOperatorAvatar(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['operator-avatar'] })
      toast({ title: 'Profile picture removed', description: 'Badges show initials again.' })
    },
    onError: (e) => toast({ title: 'Could not remove the picture', description: errOf(e), variant: 'destructive' }),
  })

  const pick = (f: File | undefined) => {
    if (!f) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) { toast({ title: 'Use a JPG, PNG or WebP picture', variant: 'destructive' }); return }
    if (f.size > MAX_MB * 1024 * 1024) { toast({ title: 'The picture is too big', description: `Use one under ${MAX_MB} MB.`, variant: 'destructive' }); return }
    save.mutate(f)
  }
  const busy = save.isPending || remove.isPending

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2"><UserCircle2 className="h-5 w-5" /><CardTitle>Operator profile picture</CardTitle></div>
        <CardDescription>
          One picture (e.g. your logo or a team photo) shown on every operator&apos;s badge on the shop floor. Without one, the badge shows the operator&apos;s initials.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-5">
        <div className="flex items-center gap-3">
          <OperatorAvatar name="Operator Name" className="h-20 w-20 text-2xl ring-4 ring-slate-100" />
          <div className="text-sm text-muted-foreground">
            <p className="font-medium text-foreground">{isLoading ? 'Loading…' : url ? 'Picture set' : 'No picture — initials shown'}</p>
            <p>JPG, PNG or WebP, up to {MAX_MB} MB. A square picture looks best.</p>
          </div>
        </div>
        <div className="ml-auto flex gap-2">
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
            onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
          <Button type="button" onClick={() => input.current?.click()} disabled={busy}>
            <ImagePlus className="mr-2 h-4 w-4" />{save.isPending ? 'Uploading…' : url ? 'Change picture' : 'Upload picture'}
          </Button>
          {url && (
            <Button type="button" variant="outline" className="text-red-600 hover:bg-red-50" onClick={() => remove.mutate()} disabled={busy}>
              <Trash2 className="mr-2 h-4 w-4" />{remove.isPending ? 'Removing…' : 'Remove'}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
