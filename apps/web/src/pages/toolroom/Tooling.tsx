// Tool Room → Tooling: one page for tools and inserts — what is on the shelf, what the operators used at the machines,
// the inserts handed to people, and the tools issued from the crib. The tabs are the former separate pages (their
// old addresses open the matching tab). A tab whose feature the company does not have is left out.
import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useHiddenPath } from '@/hooks/usePermissions'
import ToolingStock from './ToolingStock'
import ToolingUsage from './ToolingUsage'
import InsertIssues from './InsertIssues'
import ToolCrib from './ToolCrib'

const TABS = [
  { key: 'stock', label: 'Stock', path: '/toolroom/stock', Page: ToolingStock },
  { key: 'usage', label: 'Usage at machines', path: '/toolroom/usage', Page: ToolingUsage },
  { key: 'insert-issues', label: 'Insert issues', path: '/toolroom/insert-issues', Page: InsertIssues },
  { key: 'tool-issues', label: 'Tool issues & life', path: '/toolroom/crib', Page: ToolCrib },
] as const

export default function Tooling() {
  const hidden = useHiddenPath()
  const tabs = TABS.filter((t) => t.key === 'stock' || !hidden(t.path))
  const [params, setParams] = useSearchParams()
  const tab = tabs.find((t) => t.key === params.get('tab'))?.key ?? 'stock'
  return (
    <div className="space-y-4">
      <PageHeader title="Tooling" description="Tools and inserts: stock, what the operators used at the machines, and what is issued to people"
        breadcrumbs={[{ label: 'Tool Room' }, { label: 'Tooling' }]} />
      <Tabs value={tab} onValueChange={(v) => setParams(v === 'stock' ? {} : { tab: v }, { replace: true })}>
        <TabsList className="h-auto flex-wrap justify-start">
          {tabs.map((t) => <TabsTrigger key={t.key} value={t.key}>{t.label}</TabsTrigger>)}
        </TabsList>
        {tabs.map(({ key, Page }) => (
          <TabsContent key={key} value={key} className="mt-4"><Page embedded /></TabsContent>
        ))}
      </Tabs>
    </div>
  )
}
