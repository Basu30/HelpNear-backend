import { Router } from "express";
import { authMiddleware, requireRole } from "@middleware/auth.middleware";
import { 
    createJob, 
    getAllJobs, 
    getJobForCustomer,
    getJobById,
    cancelJob
} from "@controllers/job_controller";


const jobRouter = Router()


jobRouter.post('/jobs', authMiddleware, requireRole('customer'), createJob);                  // Customer creates job
jobRouter.get('/jobs', getAllJobs);                                           // All open jobs (providers browse)
jobRouter.get('/customer/jobs', authMiddleware, requireRole('customer'), getJobForCustomer);  // Customer sees their own jobs
jobRouter.get('/jobs/:jobId', authMiddleware, getJobById)                               // Single job detail
jobRouter.patch('/jobs/:jobId/cancel', authMiddleware, requireRole('customer'), cancelJob)
export default jobRouter