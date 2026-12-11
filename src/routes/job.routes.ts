import { NextFunction, Request, Response, Router } from "express";
import { authMiddleware, requireRole } from "@middleware/auth.middleware";
import { 
    createJob, 
    getAllJobs, 
    getJobForCustomer,
    getJobById,
    cancelJob
} from "@controllers/job_controller";

import { 
    uploadJobImages, 
    receiveImages,
    getJobImages,
    deleteJobImage,
    setImageVisibility,
    getProviderPortfolio,
} from "@controllers/job_image_controller";


const jobRouter = Router()

const optionalAuth = (req: Request, res: Response, next: NextFunction) => req.headers.authorization ? authMiddleware(req, res, next) : next();

jobRouter.post('/jobs', authMiddleware, requireRole('customer'), createJob);                  // Customer creates job
jobRouter.get('/jobs', getAllJobs);                                           // All open jobs (providers browse)
jobRouter.get('/customer/jobs', authMiddleware, requireRole('customer'), getJobForCustomer);  // Customer sees their own jobs
jobRouter.get('/jobs/:jobId', authMiddleware, getJobById)                               // Single job detail
jobRouter.patch('/jobs/:jobId/cancel', authMiddleware, requireRole('customer'), cancelJob)


// Job Images route
jobRouter.post('/jobs/:jobId/images', authMiddleware, receiveImages, uploadJobImages)
jobRouter.get('/jobs/:jobId/images', optionalAuth, getJobImages)                               // Public
jobRouter.delete('/jobs/:jobId/images/:imageId', authMiddleware, deleteJobImage)
jobRouter.patch('/jobs/:jobId/images/:imageId/visibility', authMiddleware, setImageVisibility) 
jobRouter.get('/providers/:providerId/portfolio', getProviderPortfolio)                        // Public


export default jobRouter
