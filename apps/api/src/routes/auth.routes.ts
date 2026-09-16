import { Router } from 'express'
import { z } from 'zod'
import { authController } from '../controllers/auth.controller'
import { authenticate } from '../middleware/auth'
import { requireRole } from '../middleware/rbac'
import { validate } from '../middleware/validate'

const router = Router()

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
})

const createUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  role: z.enum(['ADMIN', 'MANAGER', 'OPERATOR', 'QUALITY', 'STORE_KEEPER', 'FINANCE', 'HR', 'SAFETY', 'CUSTOMER']),
  employeeId: z.string().uuid().optional(),
})

const changePasswordSchema = z.object({
  currentPassword: z.string().min(6),
  newPassword: z.string().min(6),
})

router.post('/login', validate(loginSchema), authController.login)
router.post('/refresh', authController.refresh)
router.post('/logout', authController.logout)
router.get('/me', authenticate, authController.me)
router.put('/change-password', authenticate, validate(changePasswordSchema), authController.changePassword)
router.post('/users', authenticate, requireRole('ADMIN'), validate(createUserSchema), authController.createUser)
router.get('/users', authenticate, requireRole('ADMIN'), authController.listUsers)
router.put('/users/:id', authenticate, requireRole('ADMIN'), authController.updateUser)

export default router
