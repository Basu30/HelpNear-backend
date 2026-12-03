import { z } from 'zod'

export const PHONE_PATTERN = /^\+?[\d\s()-]{6,30}$/

export const customerProfileSchema = z.object({
    phone:           z.string().trim().regex(PHONE_PATTERN, 'Invalid phone number').optional(),
    city:            z.string().trim().max(100).optional(),
    district:        z.string().trim().max(100).optional(),
    default_address: z.string().trim().optional(),
})