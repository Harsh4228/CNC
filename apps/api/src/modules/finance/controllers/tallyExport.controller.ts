import { Request, Response, NextFunction } from 'express'
import { eq, and, gte, lte } from 'drizzle-orm'
import { db } from '@/config/database'
import { invoices, customers } from '@/db/schema'
import { env } from '@/config/env'
import { currentTenant } from '@/platform/context'
import { getTenantSettings } from '@/modules/admin/tenantSettings'

const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

export const tallyExportController = {
  exportXml: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { fromDate, toDate } = req.body as { fromDate: Date; toDate: Date }
      const invList = await db
        .select({
          invNo: invoices.invNo,
          invoiceDate: invoices.invoiceDate,
          totalAmount: invoices.totalAmount,
          customerName: customers.name,
        })
        .from(invoices)
        .leftJoin(customers, eq(invoices.customerId, customers.id))
        .where(and(gte(invoices.invoiceDate, fromDate), lte(invoices.invoiceDate, toDate)))

      const companyName = (await getTenantSettings()).company_name || currentTenant().name
      // Generate simple Tally XML format (all interpolated text is XML-escaped)
      const xml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${xmlEscape(companyName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        ${invList.map(inv => `
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="Sales" ACTION="Create">
            <DATE>${inv.invoiceDate.toISOString().split('T')[0].replace(/-/g, '')}</DATE>
            <VOUCHERNUMBER>${xmlEscape(inv.invNo)}</VOUCHERNUMBER>
            <PARTYLEDGERNAME>${xmlEscape(inv.customerName ?? 'Customer')}</PARTYLEDGERNAME>
            <AMOUNT>${inv.totalAmount}</AMOUNT>
          </VOUCHER>
        </TALLYMESSAGE>`).join('\n')}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`
      res.setHeader('Content-Type', 'application/xml')
      res.setHeader('Content-Disposition', 'attachment; filename="tally-export.xml"')
      res.send(xml)
    } catch (err) { next(err) }
  },
}
