import { describe, expect, test } from 'bun:test'
import { saveSchema } from '@/modules/ballooning/ballooning.validation'

const row = { balloonNo: '1', page: null, x: null, y: null, dimensionName: 'Ø25', dimensionType: 'DIAMETER' }
const save = (extra: object) => saveSchema.safeParse({ rows: [{ ...row, ...extra }], deletes: [] })

describe('balloon colour and size', () => {
  test('a colour and a size are accepted', () => expect(save({ balloonColor: '#2563eb', balloonSize: 150 }).success).toBe(true))
  test('a browser that sends neither does not set them', () => {
    const r = save({})
    expect(r.success && 'balloonColor' in r.data.rows[0]).toBe(false)
  })
  test('anything but a #rrggbb colour is refused', () => expect(save({ balloonColor: 'red;x' }).success).toBe(false))
  test('a size outside 50–300 is refused', () => expect(save({ balloonSize: 1000 }).success).toBe(false))
})
