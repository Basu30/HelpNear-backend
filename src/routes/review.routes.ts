import { Router } from "express";
import { 
    createProviderReview,
    createCustomerReview,
    getCustomerReviews,
    getProviderReviews
} from "@controllers/review_controller";

import { authMiddleware, requireRole } from "@middleware/auth.middleware";

const reviewRouter = Router();

// Customer reviews the provider after completion
reviewRouter.post(
    '/bookings/:bookingId/provider-review', 
    authMiddleware, 
    requireRole('customer'), 
    createProviderReview
)

// Provider reviews the customer after completion
reviewRouter.post(
    '/bookings/:bookingId/customer-review', 
    authMiddleware, 
    requireRole('provider'), 
    createCustomerReview
)

// Public - anyone can see provider reviews
reviewRouter.get('/providers/:providerId/reviews', getProviderReviews)

// Auth required - providers check customer trust
reviewRouter.get('/customers/:customerId/reviews', authMiddleware, getCustomerReviews)

export default reviewRouter;