import { Router } from 'express';
import { authMiddleware, requireRole } from '@middleware/auth.middleware';
import { 
    getOverview,
    listUsers,
    setUserStatus,
    listProviders,
    setProviderVerified,
    listReports,
    updateReport,
} from '@controllers/admin_controller';

const adminRouter = Router()

adminRouter.use(authMiddleware, requireRole('admin'))

adminRouter.get('/overview', getOverview)
adminRouter.get('/users', listUsers)
adminRouter.patch('/users/:userId/status', setUserStatus)
adminRouter.get('/providers', listProviders)
adminRouter.patch('/providers/:providerId/verify', setProviderVerified)
adminRouter.get('/reports', listReports)
adminRouter.patch('/reports/:reportId/resolve', updateReport)


export default adminRouter