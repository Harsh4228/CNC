import { useState } from 'react'
import { ProveOutPanel } from './ProveOutPanel'
import { ProgramComparePanel } from './ProgramComparePanel'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

/** The prove-out tab of an NC version: the checklist and, next to it, the compare with the shop's own program. */
export function ProveOutTab({ programId, versionId, hasCode }: { programId: string; versionId: string; hasCode: boolean }) {
  const [sub, setSub] = useState('record')
  return (
    <Tabs value={sub} onValueChange={setSub}>
      <TabsList className="mb-4">
        <TabsTrigger value="record">Proof record</TabsTrigger>
        <TabsTrigger value="compare">Compare with shop program</TabsTrigger>
      </TabsList>
      <TabsContent value="record"><ProveOutPanel programId={programId} versionId={versionId} /></TabsContent>
      <TabsContent value="compare"><ProgramComparePanel programId={programId} versionId={versionId} hasCode={hasCode} /></TabsContent>
    </Tabs>
  )
}
