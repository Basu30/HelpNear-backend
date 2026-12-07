import { Router } from 'express';
import { authMiddleware, requireRole } from '@middleware/auth.middleware';
import { 
    getOverview,
    listUsers,
    setUserStatus,
    listProviders,
    setProviderVerified
} from '@controllers/admin_controller';

const adminRouter = Router()

adminRouter.use(authMiddleware, requireRole('admin'))

adminRouter.get('/overview', getOverview)
adminRouter.get('/users', listUsers)
adminRouter.patch('/users/:userId/status', setUserStatus)
adminRouter.get('/providers', listProviders)
adminRouter.patch('/providers/:providerId/verify', setProviderVerified)


export default adminRouter