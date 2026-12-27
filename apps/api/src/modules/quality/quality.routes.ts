import { Router } from 'express'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, jobCardParams,
  listInspectionsQuery, createInspectionBody, updateInspectionBody, addParametersBody, evaluateInspectionBody,
  listFpaQuery, rejectFpaBody,
  listNcrQuery, createNcrBody, updateNcrBody, disposeNcrBody, closeNcrBody,
  listCapaQuery, createCapaBody, updateCapaBody, closeCapaBody,
  qualityReportQuery, traceabilityQuery,
  listSettingApprovalsQuery, createSettingApprovalBody, updateSettingApprovalBody,
  inspectorApproveBody, qualityApproveBody, rejectSettingApprovalBody, settingApprovalPrefillQuery,
} from './quality.validation'
import { emptyObject, optDate } from '@/utils/validation'
import { z } from 'zod'
import { success } from '@/utils/response'
import { itemSpc, spcExcel } from './spc.service'
import { inspectionController as inspection } from './controllers/inspection.controller'
import { firstPieceController as firstPiece } from './controllers/firstPiece.controller'
import { ncrController as ncr } from './controllers/ncr.controller'
import { capaController as capa } from './controllers/capa.controller'
import { settingApprovalController as settingApproval } from './controllers/settingApproval.controller'
import { reportController as report } from './controllers/report.controller'

const router = Router()

const QA = requirePermission('quality.edit')

// Inspections
router.get('/inspections', requireInternal, validate({ query: listInspectionsQuery }), inspection.list)
router.post('/inspections', QA, validate({ body: createInspectionBody }), inspection.create)
router.post('/inspections/evaluate', QA, validate({ body: evaluateInspectionBody }), inspection.evaluateParameters)
router.get('/inspections/:id', requireInternal, validate({ params: idParams }), inspection.get)
router.put('/inspections/:id', QA, validate({ params: idParams, body: updateInspectionBody }), inspection.update)
router.post('/inspections/:id/parameters', QA, validate({ params: idParams, body: addParametersBody }), inspection.addParameters)

// First piece approvals
router.get('/first-piece-approvals', requireInternal, validate({ query: listFpaQuery }), firstPiece.list)
router.post('/first-piece-approvals/:jobCardId/approve', QA, validate({ params: jobCardParams, body: emptyObject }), firstPiece.approve)
router.post('/first-piece-approvals/:jobCardId/reject', QA, validate({ params: jobCardParams, body: rejectFpaBody }), firstPiece.reject)

// NCR
router.get('/ncr', requireInternal, validate({ query: listNcrQuery }), ncr.list)
router.post('/ncr', QA, validate({ body: createNcrBody }), ncr.create)
router.get('/ncr/:id', requireInternal, validate({ params: idParams }), ncr.get)
router.put('/ncr/:id', QA, validate({ params: idParams, body: updateNcrBody }), ncr.update)
router.post('/ncr/:id/dispose', QA, validate({ params: idParams, body: disposeNcrBody }), ncr.dispose)
router.post('/ncr/:id/close', QA, validate({ params: idParams, body: closeNcrBody }), ncr.close)

// CAPA
router.get('/capa', requireInternal, validate({ query: listCapaQuery }), capa.list)
router.post('/capa', QA, validate({ body: createCapaBody }), capa.create)
router.get('/capa/:id', requireInternal, validate({ params: idParams }), capa.get)
router.put('/capa/:id', QA, validate({ params: idParams, body: updateCapaBody }), capa.update)
router.post('/capa/:id/close', QA, validate({ params: idParams, body: closeCapaBody }), capa.close)

// Company name and logo for the printed quality forms
router.get('/letterhead', requireInternal, validate({ query: emptyObject }), settingApproval.letterhead)

// Setting Approval Report (F-QA-11)
router.get('/setting-approvals', requireInternal, validate({ query: listSettingApprovalsQuery }), settingApproval.list)
router.get('/setting-approvals/prefill', requireInternal, validate({ query: settingApprovalPrefillQuery }), settingApproval.prefill)
router.post('/setting-approvals', requirePermission('quality.setting_request'), validate({ body: createSettingApprovalBody }), settingApproval.create)
router.get('/setting-approvals/:id', requireInternal, validate({ params: idParams }), settingApproval.get)
router.put('/setting-approvals/:id', QA, validate({ params: idParams, body: updateSettingApprovalBody }), settingApproval.update)
router.post('/setting-approvals/:id/inspector-approve', QA, validate({ params: idParams, body: inspectorApproveBody }), settingApproval.inspectorApprove)
router.post('/setting-approvals/:id/quality-approve', QA, validate({ params: idParams, body: qualityApproveBody }), settingApproval.qualityApprove)
router.post('/setting-approvals/:id/reject', QA, validate({ params: idParams, body: rejectSettingApprovalBody }), settingApproval.reject)

// Reports & Traceability
router.get('/reports/summary', requireInternal, validate({ query: qualityReportQuery }), report.summary)
router.get('/traceability', requireInternal, validate({ query: traceabilityQuery }), report.traceability)

// SPC / capability per dimension of an item (control charts, Cp / Cpk / Pp / Ppk); format=xlsx for the PPAP study
const spcQuery = z.object({
  from: optDate.optional(), to: optDate.optional(),
  subgroupSize: z.coerce.number().int().min(1).max(10).optional(),
  format: z.enum(['json', 'xlsx']).optional(),
})
router.get('/spc/items/:id', requirePermission('quality.view', 'engineering.view'), validate({ params: idParams, query: spcQuery }), async (req, res, next) => {
  try {
    const q = req.query as unknown as z.infer<typeof spcQuery>
    const opts = { from: q.from, to: q.to, subgroupSize: q.subgroupSize }
    if (q.format === 'xlsx') {
      const { buffer, fileName } = await spcExcel(req.params.id, opts)
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
      res.send(buffer)
      return
    }
    success(res, await itemSpc(req.params.id, opts))
  } catch (err) { next(err) }
})

export default router
