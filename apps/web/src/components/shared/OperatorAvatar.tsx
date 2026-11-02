// The operator's round badge: the company's profile picture (Admin → Settings) when one is set, else initials.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { adminApi } from '@/lib/api'
import { cn, getFileUrl } from '@/lib/utils'

/** "Denish Vasani" → "DV" */
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?'

export const useOperatorAvatar = () => useQuery({
  queryKey: ['operator-avatar'],
  queryFn: adminApi.getOperatorAvatar,
  staleTime: 5 * 60_000,
  select: (d) => getFileUrl(d.path),
})

export function OperatorAvatar({ name, className }: { name: string; className?: string }) {
  const { data: url } = useOperatorAvatar()
  // A picture that fails to load (removed, signed out of files) falls back to initials
  const [failed, setFailed] = useState<string | null>(null)
  const show = url && failed !== url
  return (
    <span className={cn('flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary font-bold text-primary-foreground', className)}>
      {show
        ? <img src={url} alt="" className="h-full w-full object-cover" onError={() => setFailed(url)} />
        : initials(name)}
    </span>
  )
}
