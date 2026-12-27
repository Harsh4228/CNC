import { describe, expect, it } from 'bun:test'
import { ALL_TAGS, TAG_TYPES, batchTags, rawTag, tagHtml, tagSheetsDocument, tagValues } from '@/lib/tagDocs'

const company = { name: 'Globe Overseas', logoUrl: 'data:image/png;base64,AAAA' }
const item = { id: 'i1', code: 'GI0001', name: 'Valve body <A>', customerPartNo: 'CPN-42', materialGrade: 'SS316', idSize: 45, drawingNo: 'DRG-9', revision: 'B', customer: null }
const batch = { id: 'b1', woNo: 'WO-0007', qty: 100, qtyCompleted: 80, qtyRejected: 5, status: 'RELEASED', dueDate: null, poNo: 'PO-77', orderQty: 120 }
const quality = {
  rejection: [{ reason: 'Oversize bore', qty: 3 }, { reason: 'Blow hole', qty: 2 }],
  rework: [{ reason: 'Burr', qty: 4 }],
  ncrNos: ['NCR-0001'],
  returns: [{ returnNo: 'CR-0002', customerRef: 'REJ-9', reason: 'Thread gauge fails', received: 6, scrap: 2, rework: 1 }],
}

const process = { operation: 'VMC finish', machine: 'VMC-02', operator: 'Ravi', finishedQty: 92, previous: 'VMC finish', next: 'Deburring' }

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

  it('every batch tag shows batch no, batch qty, part code and customer part no', () => {
    for (const k of ['finish', 'inprocess', 'ok', 'rework', 'rejection'] as const) {
      const h = batchTags(k, company, item, batch, quality)
      expect(h).toContain('WO-0007')
      expect(h).toContain('>100<')
      expect(h).toContain('GI0001')
      expect(h).toContain('CPN-42')
    }
  })

  it('the raw material tag shows the lot no and lot qty', () => {
    const h = rawTag(company, item, { lotNo: 'IL-26-00005', qtyReceived: 250 }, batch)
    expect(h).toContain('Lot No.')
    expect(h).toContain('IL-26-00005')
    expect(h).toContain('>250<')
    expect(h).toContain('GI0001')
    expect(h).not.toContain('WO-0007')
  })

  it('fills from the item and the batch, escapes text, leaves unknowns empty', () => {
    const h = tagHtml('inprocess', company, tagValues(item, { batch }))
    expect(h).toContain('Valve body &lt;A&gt;')
    expect(h).toContain('SS316')
    expect(h).toContain('PO-77')
    expect(h).toContain('>120<')
    expect(h).toContain('DRG-9')
    expect(tagHtml('inprocess', company)).not.toContain('SS316')
  })

  it('OK tag: good pieces; Rejection tag: reasons with quantities, NCR, and customer returns', () => {
    const ok = batchTags('ok', company, item, batch, quality)
    expect(ok).toContain('>80<')
    expect(ok).not.toContain('Rejection Reason')
    expect(ok).toContain('DRG-9')
    const rej = batchTags('rejection', company, item, batch, quality)
    expect(rej).toContain('Oversize bore – 3')
    expect(rej).toContain('Blow hole – 2')
    expect(rej).toContain('Customer return CR-0002 (REJ-9): Thread gauge fails – 2')
    expect(rej).toContain('NCR-0001')
    expect(rej).toContain('>7<') // 5 rejected in the batch + 2 scrapped from the customer return
    expect(rej).toContain('Rejection Reason')
    expect(rej).not.toContain('Rework Reason')
  })

  it('Rework tag: reasons and quantity, nothing when none is recorded', () => {
    const rw = batchTags('rework', company, item, batch, quality)
    expect(rw).toContain('Burr – 4')
    expect(rw).toContain('>5<') // 4 in the batch + 1 from the customer return
    expect(batchTags('rework', company, item, batch, null)).not.toContain('Burr')
  })

  it('lays six tags on a page and starts a new page after that', () => {
    const six = ALL_TAGS.map((k) => tagHtml(k, company))
    expect(tagSheetsDocument('x', six).match(/class="sheet"/g)?.length).toBe(1)
    expect(tagSheetsDocument('x', [...six, ...six.slice(0, 1)]).match(/class="sheet"/g)?.length).toBe(2)
  })

  it('finish tag: finished qty, operation, machine, operator, heat no; in-process: previous and next process', () => {
    const f = batchTags('finish', company, item, batch, quality, process, 'HT-551')
    for (const t of ['Finished Qty.', '>92<', 'VMC finish', 'VMC-02', 'Ravi', 'HT-551', 'DRG-9']) expect(f).toContain(t)
    const ip = batchTags('inprocess', company, item, batch, quality, process)
    expect(ip).toContain('Deburring')
    expect(ip).toContain('Previous Process')
  })

  it('raw material tag shows the heat no of the lot', () => {
    expect(rawTag(company, item, { lotNo: 'L1', qtyReceived: 5, heatNo: 'HT-9' })).toContain('HT-9')
  })

  it('prints the company\'s form number on every tag, the standard one when none is set', () => {
    for (const k of ALL_TAGS) {
      expect(tagHtml(k, { ...company, formNo: 'F QA 05 (01/02.06.2026)' })).toContain('F QA 05 (01/02.06.2026)')
      expect(tagHtml(k, company)).toContain('F QA 05 (00/10.03.2025)')
    }
  })

  it('blank tags keep a fixed column layout so empty boxes stay wide', () => {
    const h = tagHtml('finish', company)
    expect(h).toContain('<colgroup>')
    expect(tagSheetsDocument('x', [h])).toContain('table-layout:fixed')
  })
})
