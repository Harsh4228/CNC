// A person's round badge: their own photo (Admin → Users) when set, else their initials.
import { useState } from 'react'
import { cn, getFileUrl } from '@/lib/utils'
import { initials } from './OperatorAvatar'

export function UserAvatar({ name, photo, className }: { name: string; photo?: string | null; className?: string }) {
  const url = getFileUrl(photo ?? null)
  // A picture that fails to load (file removed) falls back to initials
  const [failed, setFailed] = useState<string | null>(null)
  const show = url && failed !== url
  return (
    <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-xs font-bold text-primary', className)}>
      {show ? <img src={url} alt="" className="h-full w-full object-cover" onError={() => setFailed(url)} /> : initials(name)}
    </span>
  )
}
