import { Router } from 'express'
import { qualityController } from '../controllers/quality.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

router.get('/inspections', qualityController.listInspections)
router.post('/inspections', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.createInspection)
router.get('/inspections/:id', qualityController.getInspection)
router.put('/inspections/:id', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.updateInspection)
router.post('/inspections/:id/parameters', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.addParameters)

router.get('/first-piece-approvals', qualityController.listFirstPieceApprovals)
router.post('/first-piece-approvals/:jobCardId/approve', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.approveFirstPiece)
router.post('/first-piece-approvals/:jobCardId/reject', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.rejectFirstPiece)

router.get('/ncr', qualityController.listNcr)
router.post('/ncr', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.createNcr)
router.get('/ncr/:id', qualityController.getNcr)
router.put('/ncr/:id', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.updateNcr)
router.post('/ncr/:id/dispose', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.disposeNcr)
router.post('/ncr/:id/close', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.closeNcr)

router.get('/capa', qualityController.listCapa)
router.post('/capa', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.createCapa)
router.get('/capa/:id', qualityController.getCapa)
router.put('/capa/:id', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.updateCapa)
router.post('/capa/:id/close', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.closeCapa)

// Setting Approval Report (F-QA-11)
router.get('/setting-approvals', qualityController.listSettingApprovals)
router.post('/setting-approvals', requireAny('ADMIN', 'MANAGER', 'QUALITY', 'OPERATOR'), qualityController.createSettingApproval)
router.get('/setting-approvals/:id', qualityController.getSettingApproval)
router.put('/setting-approvals/:id', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.updateSettingApproval)
router.post('/setting-approvals/:id/inspector-approve', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.inspectorApprove)
router.post('/setting-approvals/:id/quality-approve', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.qualityApprove)
router.post('/setting-approvals/:id/reject', requireAny('ADMIN', 'MANAGER', 'QUALITY'), qualityController.rejectSettingApproval)

// Reports & Traceability
router.get('/reports/summary', qualityController.getQualityReport)
router.get('/traceability', qualityController.getTraceability)

export default router
