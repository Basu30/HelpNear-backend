import { Router } from "express";
import rateLimit from "express-rate-limit";
import { 
    register, 
    login, 
    getMe, 
    refresh, 
    logout,
    forgotPassword,
    resetPassword,
} from "@controllers/auth.controller";
import { authMiddleware } from "@middleware/auth.middleware";

const router = Router();
const resetLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 }) // limited to reset password

router.post('/register', register)
router.post('/login', login)
router.post('/refresh', refresh)
router.post('/logout', logout)
router.post('/forgot-password', resetLimit, forgotPassword)
router.post('/reset-password', resetPassword)

// What: authMiddleware runs first - verifies token
//       then getMe runs - returns user data
router.get('/me', authMiddleware, getMe)

export default router