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
  children: React.ReactNode
}

/**
 * A full page for a create / edit form (instead of a popup): header with Cancel / Save, the fields, and the same
 * buttons again at the bottom. Same look as Machines → New (pages/master/MachineForm).
 */
export function FormPage({ title, description, breadcrumbs, backTo, onSubmit, saving, submitLabel = 'Save', card = true, children }: FormPageProps) {
  const navigate = useNavigate()
  const savingLabel = 'Saving…'
  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <PageHeader
        title={title}
        description={description}
        breadcrumbs={breadcrumbs}
        actions={<>
          <Button type="button" variant="outline" onClick={() => navigate(backTo)}><ArrowLeft className="mr-2 h-4 w-4" />Cancel</Button>
          <Button type="submit" disabled={saving}><Save className="mr-2 h-4 w-4" />{saving ? savingLabel : submitLabel}</Button>
        </>}
      />
      {card ? <Card><CardContent className="pt-6">{children}</CardContent></Card> : children}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => navigate(backTo)}>Cancel</Button>
        <Button type="submit" disabled={saving}><Save className="mr-2 h-4 w-4" />{saving ? savingLabel : submitLabel}</Button>
      </div>
    </form>
  )
}
