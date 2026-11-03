import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

interface ModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: React.ReactNode
  footer?: React.ReactNode
  /** Desktop: compact prompts, simple forms, complex forms, tables/editors, large workspaces. */
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl'
}

const sizeClasses = {
  sm: 'max-w-md',
  md: 'max-w-lg md:max-w-screen-sm',
  lg: 'max-w-2xl md:max-w-4xl',
  xl: 'max-w-4xl md:max-w-6xl',
  '2xl': 'max-w-6xl md:max-w-[1400px]',
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'md',
}: ModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`${sizeClasses[size]} md:flex md:flex-col md:overflow-hidden`}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="min-h-0 min-w-0 py-2 max-h-[70vh] overflow-auto overscroll-contain -mx-1 px-1 md:max-h-none md:flex-1 md:[scrollbar-gutter:stable]">{children}</div>
        {footer && <DialogFooter className="border-t pt-4">{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  )
}
