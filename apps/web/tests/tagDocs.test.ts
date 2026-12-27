import { describe, expect, it } from 'bun:test'
import { ALL_TAGS, TAG_TYPES, batchTags, tagHtml, tagSheetsDocument, tagValues } from '@/lib/tagDocs'

const company = { name: 'Globe Overseas', logoUrl: 'data:image/png;base64,AAAA' }
const item = { id: 'i1', code: 'GI0001', name: 'Valve body <A>', materialGrade: 'SS316', idSize: 45, drawingNo: 'DRG-9', revision: 'B', customer: null }
const batch = { id: 'b1', woNo: 'WO-0007', qty: 100, qtyCompleted: 80, qtyRejected: 5, status: 'RELEASED', dueDate: null, poNo: 'PO-77' }

describe('tags', () => {
  it('has the six tags of the shop sheet in its order', () => {
    expect(ALL_TAGS).toEqual(['finish', 'inprocess', 'raw', 'ok', 'rework', 'rejection'])
    expect(TAG_TYPES.finish.title).toBe('Finish Machining Parts')
    expect(TAG_TYPES.rejection.fill).toBe('#c00000')
  })

  it('prints the form number, the logo and the inspected / approved boxes', () => {
    const h = tagHtml('finish', company, tagValues(item, { batch }))
    expect(h).toContain('F QA 05 (00/10.03.2025)')
    expect(h).toContain('data:image/png;base64,AAAA')
    expect(h).toContain('Inspected by')
    expect(h).toContain('Approved by')
  })

  it('fills from the item and the batch, escapes text, leaves unknowns empty', () => {
    const h = tagHtml('inprocess', company, tagValues(item, { batch }))
    expect(h).toContain('Valve body &lt;A&gt;')
    expect(h).toContain('SS316')
    expect(h).toContain('PO-77')
    expect(h).toContain('DRG-9')
    const blank = tagHtml('inprocess', company)
    expect(blank).not.toContain('SS316')
  })

  it('shows good pieces on the OK tag and rejected pieces on the Rejection tag', () => {
    expect(batchTags('ok', company, item, batch)).toContain('>80<')
    expect(batchTags('rejection', company, item, batch)).toContain('>5<')
    expect(batchTags('rework', company, item, batch)).not.toContain('>100<')
  })

  it('lays six tags on a page and starts a new page after that', () => {
    const six = ALL_TAGS.map((k) => tagHtml(k, company))
    expect(tagSheetsDocument('x', six).match(/class="sheet"/g)?.length).toBe(1)
    expect(tagSheetsDocument('x', [...six, ...six.slice(0, 1)]).match(/class="sheet"/g)?.length).toBe(2)
  })
})
