import { Router } from "express";
import { authMiddleware, requireRole } from "@middleware/auth.middleware";
import getCustomers, { getOwnProfile, updateOwnProfile } from '@controllers/customer_controller'


const customerRouter = Router()

customerRouter.get('/customers', authMiddleware, getCustomers)



customerRouter.get('/customers',        authMiddleware, requireRole('admin'),    getCustomers)
customerRouter.get('/customer/profile',   authMiddleware, requireRole('customer'), getOwnProfile)
customerRouter.patch('/customer/profile', authMiddleware, requireRole('customer'), updateOwnProfile)

export default customerRouter;