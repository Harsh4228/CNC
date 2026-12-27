import { useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { masterApi } from '@/lib/api'
import { ItemReadiness } from '@/components/engineering/ItemReadiness'
import { usePermissions } from '@/hooks/usePermissions'
import { useEditMode, useEditSection } from '@/components/shared/EditMode'
import { DetailPage, DetailHeader } from '@/components/shared/DetailPage'
import { extraPayload, type DrawingWeight } from './ItemExtraFields'
import { ItemReleaseBar } from './ItemQualityCards'
import { showsInline } from '@/lib/itemWorkspace'
import { ItemDetailsTab } from './itemDetail/ItemDetailsTab'
import { itemEditSchema, type ItemFormData } from './itemDetail/itemSchema'
import { visibleItemTabs, type ItemTabContext } from './itemDetail/itemTabs'

/**
 * Item page: opens in VIEW mode. The sticky top bar (name, code, status, tabs, Edit ↔ View, Save) stays visible
 * while scrolling; "Edit" unlocks every tab, the one "Save" saves all changed tabs.
 */
export default function ItemDetail() {
  return (
    <DetailPage>
      <ItemDetailPage />
    </DetailPage>
  )
}

function ItemDetailPage() {
  // Piece cost shows prices and rates: only for roles that may see costs
  const perms = usePermissions()
  const canSeeCosts = perms.can('costing.view')
  const { id = '' } = useParams<{ id: string }>()
  const qc = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const { editing } = useEditMode()
  const tab = searchParams.get('tab') ?? 'details'
  // The Manufacturing workspace holds the routing / dimensions editors inline: this page then leaves out its own
  // hidden copy of the same editor, so one editor is never mounted twice
  const rawStep = searchParams.get('step')
  const inlineRouting = showsInline(tab, rawStep, 'routing')
  const inlineDims = showsInline(tab, rawStep, 'drawing')
  const setTab = (t: string) => {
    const next = new URLSearchParams(searchParams)
    if (t === 'details') next.delete('tab'); else next.set('tab', t)
    setSearchParams(next, { replace: true })
  }

  const { data: item, isLoading } = useQuery({
    queryKey: ['item', id],
    queryFn: () => masterApi.getItem(id),
    enabled: !!id,
  })
  // The tab's name: part code · product name (the heading itself holds labels + values)
  const tabHead = item as { code?: string | null; name?: string | null } | undefined
  const tabTitle = [tabHead?.code, tabHead?.name].filter(Boolean).join(' · ') || undefined

  // Part weights read from the item's drawings (offered next to the input / finish weight)
  const drawingWeights: DrawingWeight[] = ((item as any)?.drawings ?? [])
    .filter((d: any) => Number(d.weightKg) > 0)
    .map((d: any) => ({ label: `Drawing ${d.drawingNo}`, weightKg: Math.round(Number(d.weightKg) * 1000) / 1000 }))

  // ── Details: edited in place (edit mode), saved with the page's Save ─────

  const {
    register: regItem,
    handleSubmit: handleItem,
    reset: resetItem,
    control: ctrlItem,
    watch: watchItem,
    setValue: setItemValue,
    formState: { errors: itemErrors, isDirty: detailsDirty },
  } = useForm<ItemFormData>({ resolver: zodResolver(itemEditSchema) })

  const hasPrimaryDrawing = !!(item as any)?.drawings?.some((d: any) => d.isPrimary)
  const itemValues = (it: any): ItemFormData => ({
    name: it.name ?? '',
    category: it.category ?? '',
    materialSpec: it.materialSpec ?? '',
    weightKg: it.weightKg != null ? String(Number(it.weightKg)) : '',
    unit: it.unit ?? 'PCS',
    customerId: it.customerId ?? '',
    description: it.description ?? '',
    isActive: it.isActive ?? true,
    customerPartNo: it.customerPartNo ?? '',
    drawingNo: it.drawingNo ?? '',
    stockShape: it.stockShape ?? '',
    stockSizeMm: it.stockSizeMm ?? '',
    stockWidthMm: it.stockWidthMm ?? '',
    stockLengthMm: it.stockLengthMm ?? '',
    stockWeightKg: it.stockWeightKg != null ? String(Number(it.stockWeightKg)) : '',
    rawMaterialId: it.rawMaterialId ?? it.rawMaterial?.id ?? '',
    handlingCharge: it.handlingCharge != null ? String(Number(it.handlingCharge)) : '',
    hsnCode: it.hsnCode ?? '',
    startFrom: it.startFrom ?? '',
    boughtPricePerPiece: it.boughtPricePerPiece != null ? String(Number(it.boughtPricePerPiece)) : (it.boughtPricePerPiece === null ? '' : undefined),
  })
  // The form follows the saved item; fields you changed and haven't saved are kept (e.g. after taking a value
  // over from "Drawing vs Item", the other fields update without losing your edits)
  useEffect(() => {
    if (item) resetItem(itemValues(item), detailsDirty ? { keepDirtyValues: true } : undefined)
  }, [item, editing]) // eslint-disable-line react-hooks/exhaustive-deps

  const updateItemMutation = useMutation({
    mutationFn: ({ customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg, weightKg, rawMaterialId, handlingCharge, hsnCode, startFrom, boughtPricePerPiece, drawingNo, ...d }: ItemFormData) => masterApi.updateItem(id, {
      ...d,
      // With a primary drawing the Drawing ID is that drawing's number (Drawings tab)
      ...(hasPrimaryDrawing ? {} : { drawingNo: drawingNo?.trim() || null }),
      ...extraPayload({ customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg, weightKg, rawMaterialId, handlingCharge, hsnCode, startFrom, boughtPricePerPiece }),
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item', id] })
      qc.invalidateQueries({ queryKey: ['items'] })
    },
  })

  useEditSection('details', detailsDirty, {
    save: (auto) => new Promise<void>((resolve, reject) => {
      handleItem(
        async d => {
          try { await updateItemMutation.mutateAsync(d); resetItem(d); resolve() } catch (e) { reject(e) }
        },
        () => { if (!auto) setTab('details'); reject(new Error('Check the highlighted fields on the Details tab')) },
      )()
    }),
    discard: () => { if (item) resetItem(itemValues(item)) },
  })

  // ─────────────────────────────────────────────────────────────────────────

  if (isLoading) return <MachineLoader label="Loading item..." />

  const tabContext: ItemTabContext = {
    id, item: item as ItemTabContext['item'], setTab, inlineRouting, inlineDims,
    details: (
      <ItemDetailsTab id={id} item={item} editing={editing} hasPrimaryDrawing={hasPrimaryDrawing} drawingWeights={drawingWeights}
        canSeeCosts={canSeeCosts} canEditPhotos={perms.can('items.edit')}
        form={{ register: regItem, control: ctrlItem, watch: watchItem, setValue: setItemValue, errors: itemErrors }} />
    ),
  }

  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={setTab}>
        <DetailHeader
          breadcrumbs={[{ label: 'Master Data' }, { label: 'Items', href: '/master/items' }, { label: (item as any)?.name ?? '' }]}
          // The part name is the title; status beside it; the codes the shop talks in on one labelled line under it
          title={<span className="whitespace-normal break-words" data-tab-title={tabTitle}>{(item as any)?.name ?? ''}</span>}
          badges={<span className="flex flex-wrap items-center gap-2">
            {/* Make this part ready: a ring with "5 of 7 steps" — click for the steps */}
            {id && <ItemReadiness itemId={id} onOpenTab={setTab} />}
            {(item as any)?.itemType && (
              <Badge variant={(item as any).itemType === 'JOB_WORK' ? 'info' : 'outline'} className="h-7 px-2.5 text-xs">
                {(item as any).itemType === 'JOB_WORK' ? 'Job work' : 'In-house'}
              </Badge>
            )}
            {(item as any)?.status && (
              <Badge variant={(item as any).status === 'RELEASED' ? 'success' : 'warning'} className="h-7 px-2.5 text-xs">
                {(item as any).status === 'RELEASED' ? 'Released' : 'Draft'}
              </Badge>
            )}
          </span>}
          subtitle={<dl className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
            {([['Part code', (item as any)?.code], ['Customer part code', (item as any)?.customerPartNo], ['Drawing no.', (item as any)?.drawingNo]] as const)
              .filter(([, v]) => v)
              .map(([label, v]) => (
                <div key={label} className="flex items-baseline gap-1.5">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-mono font-semibold text-foreground">{v}</dd>
                </div>
              ))}
          </dl>}
          backTo="/master/items"
          tabs={visibleItemTabs(perms.can).map(({ value, label }) => ({ value, label }))}
        />

        {item && <div className="mt-4"><ItemReleaseBar item={item as any} /></div>}

        {visibleItemTabs(perms.can).map(t => (
          <TabsContent key={t.value} value={t.value} forceMount={t.keepMounted || undefined}
            className={t.keepMounted ? 'mt-4 space-y-4 data-[state=inactive]:hidden' : 'mt-4'}>
            {t.render(tabContext)}
          </TabsContent>
        ))}
      </Tabs>

    </div>
  )
}
