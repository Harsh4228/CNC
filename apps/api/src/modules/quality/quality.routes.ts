import { Router } from 'express'
import { qualityController } from './quality.controller'
import { requireAny, requireInternal } from '@/middleware/rbac'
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
} from './quality.validators'
import { emptyObject } from '@/utils/validation'

const router = Router()

const QA = requireAny('ADMIN', 'MANAGER', 'QUALITY')

// Inspections
router.get('/inspections', requireInternal, validate({ query: listInspectionsQuery }), qualityController.listInspections)
router.post('/inspections', QA, validate({ body: createInspectionBody }), qualityController.createInspection)
router.post('/inspections/evaluate', QA, validate({ body: evaluateInspectionBody }), qualityController.evaluateParameters)
router.get('/inspections/:id', requireInternal, validate({ params: idParams }), qualityController.getInspection)
router.put('/inspections/:id', QA, validate({ params: idParams, body: updateInspectionBody }), qualityController.updateInspection)
router.post('/inspections/:id/parameters', QA, validate({ params: idParams, body: addParametersBody }), qualityController.addParameters)

// First piece approvals
router.get('/first-piece-approvals', requireInternal, validate({ query: listFpaQuery }), qualityController.listFirstPieceApprovals)
router.post('/first-piece-approvals/:jobCardId/approve', QA, validate({ params: jobCardParams, body: emptyObject }), qualityController.approveFirstPiece)
router.post('/first-piece-approvals/:jobCardId/reject', QA, validate({ params: jobCardParams, body: rejectFpaBody }), qualityController.rejectFirstPiece)

// NCR
router.get('/ncr', requireInternal, validate({ query: listNcrQuery }), qualityController.listNcr)
router.post('/ncr', QA, validate({ body: createNcrBody }), qualityController.createNcr)
router.get('/ncr/:id', requireInternal, validate({ params: idParams }), qualityController.getNcr)
router.put('/ncr/:id', QA, validate({ params: idParams, body: updateNcrBody }), qualityController.updateNcr)
router.post('/ncr/:id/dispose', QA, validate({ params: idParams, body: disposeNcrBody }), qualityController.disposeNcr)
router.post('/ncr/:id/close', QA, validate({ params: idParams, body: closeNcrBody }), qualityController.closeNcr)

// CAPA
router.get('/capa', requireInternal, validate({ query: listCapaQuery }), qualityController.listCapa)
router.post('/capa', QA, validate({ body: createCapaBody }), qualityController.createCapa)
router.get('/capa/:id', requireInternal, validate({ params: idParams }), qualityController.getCapa)
router.put('/capa/:id', QA, validate({ params: idParams, body: updateCapaBody }), qualityController.updateCapa)
router.post('/capa/:id/close', QA, validate({ params: idParams, body: closeCapaBody }), qualityController.closeCapa)

// Setting Approval Report (F-QA-11)
router.get('/setting-approvals', requireInternal, validate({ query: listSettingApprovalsQuery }), qualityController.listSettingApprovals)
router.get('/setting-approvals/prefill', requireInternal, validate({ query: settingApprovalPrefillQuery }), qualityController.prefillSettingApproval)
router.post('/setting-approvals', requireAny('ADMIN', 'MANAGER', 'QUALITY', 'OPERATOR'), validate({ body: createSettingApprovalBody }), qualityController.createSettingApproval)
router.get('/setting-approvals/:id', requireInternal, validate({ params: idParams }), qualityController.getSettingApproval)
router.put('/setting-approvals/:id', QA, validate({ params: idParams, body: updateSettingApprovalBody }), qualityController.updateSettingApproval)
router.post('/setting-approvals/:id/inspector-approve', QA, validate({ params: idParams, body: inspectorApproveBody }), qualityController.inspectorApprove)
router.post('/setting-approvals/:id/quality-approve', QA, validate({ params: idParams, body: qualityApproveBody }), qualityController.qualityApprove)
router.post('/setting-approvals/:id/reject', QA, validate({ params: idParams, body: rejectSettingApprovalBody }), qualityController.rejectSettingApproval)

// Reports & Traceability
router.get('/reports/summary', requireInternal, validate({ query: qualityReportQuery }), qualityController.getQualityReport)
router.get('/traceability', requireInternal, validate({ query: traceabilityQuery }), qualityController.getTraceability)

export default router
