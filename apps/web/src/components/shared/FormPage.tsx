import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Save } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'

interface FormPageProps {
  title: string
  description?: string
  breadcrumbs: { label: string; href?: string }[]
  /** Where Cancel goes (the list the form was opened from) */
  backTo: string
  /** Already wrapped with react-hook-form's handleSubmit */
  onSubmit: React.FormEventHandler<HTMLFormElement>
  saving?: boolean
  /** "Save", "Create"… */
  submitLabel?: string
  /** Card around the fields; turn off when the children bring their own cards */
  card?: boolean
  /** 'top': Cancel / Save beside the title (short forms seen whole); default 'bottom': the sticky bar */
  actionsAt?: 'top' | 'bottom'
  children: React.ReactNode
}

/**
 * A full page for a create / edit form (instead of a popup): header, the fields, and one Cancel / Save bar that stays
 * at the bottom of the screen while the form scrolls (one button per action — CONSTITUTION, UI rules).
 */
export function FormPage({ title, description, breadcrumbs, backTo, onSubmit, saving, submitLabel = 'Save', card = true, actionsAt = 'bottom', children }: FormPageProps) {
  const navigate = useNavigate()
  const savingLabel = 'Saving…'
  const buttons = <>
    <Button type="button" variant="outline" onClick={() => navigate(backTo)}><ArrowLeft className="mr-2 h-4 w-4" />Cancel</Button>
    <Button type="submit" disabled={saving}><Save className="mr-2 h-4 w-4" />{saving ? savingLabel : submitLabel}</Button>
  </>
  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <PageHeader
        title={title}
        description={description}
        breadcrumbs={breadcrumbs}
        actions={actionsAt === 'top' ? buttons : undefined}
      />
      {card ? <Card><CardContent className="pt-6">{children}</CardContent></Card> : children}
      {actionsAt === 'bottom' && <FormActionBar>{buttons}</FormActionBar>}
    </form>
  )
}

/** Cancel / Save bar of a long form: stays in view at the bottom of the screen while the fields scroll. */
export function FormActionBar({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky bottom-0 z-20 -mx-4 flex flex-wrap justify-end gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/80 md:-mx-6 md:px-6 print:hidden">
      {children}
    </div>
  )
}
