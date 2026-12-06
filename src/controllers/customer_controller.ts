import { query, withTransaction } from '@db'
import { Request, Response, NextFunction } from 'express'
import HttpError from '@utils/http-error'
import { customerProfileSchema } from '@validators/customer.validator'



// GET ALL CUSTOMERS
/**
 * What: returns all customers, including suspended ones (admin only)
 * When: GET /api/v1/customers
 */
const getCustomers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
        const page   = Math.max(Number(req.query.page) || 1, 1)
        const limit  = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100)
        const offset = (page - 1) * limit
        const result = await query(
            `Select
                u.id, u.full_name, u.email, u.phone,
                u.is_active, u.created_at AS member_since,
                cp.city, cp.district, cp.default_address,
                cp.average_rating, cp.total_reviews,
                cp.total_completed_bookings, cp.total_cancelled_bookings
            From users u
            Join customer_profiles cp ON cp.user_id = u.id
            Where u.role = 'customer'
            Order by cp.average_rating DESC, u.created_at DESC
            Limit $1 Offset $2`,
            [limit, offset]
        )

        res.status(200).json({
            customers: result.rows,
            count: result.rowCount,
            page,
            limit
        })
    } catch (err) {
        next(err)
    }
}

// GET OWN PROFILE
/**
 * What: the logged-in customer's own profile
 * When: GET /api/v1/customer/profile
 * Why: the id comes from the token, so a customer can only read their own row
 */
// GET OWN PROFILE (now includes account fields from users)
export const getOwnProfile = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
        const result = await query(
            `Select
                cp.id, cp.user_id, cp.profile_image_url,
                cp.city, cp.district, cp.default_address,
                cp.is_phone_verified, cp.is_identity_verified,
                cp.average_rating, cp.total_reviews,
                cp.total_completed_bookings, cp.total_cancelled_bookings,
                u.full_name, u.email, u.phone, u.is_email_verified,
                u.created_at AS member_since
            From customer_profiles cp
            Join users u ON u.id = cp.user_id
            Where cp.user_id = $1`,
            [req.user!.userId]
        )

        if (result.rows.length === 0) {
            throw new HttpError('Profile not found', 404)
        }

        res.status(200).json({ profile: result.rows[0] })
    } catch (err) {
        next(err)
    }
}
// UPDATE OWN PROFILE
/**
 * Why withTransaction: phone lives in `users`, location lives in `customer_profiles`.
 *   Two tables change together, so both save or neither does.
 * Why reset is_phone_verified: a new number has not been verified yet,
 *   and providers see that flag as a trust signal.
 */
export const updateOwnProfile = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
        const parsed = customerProfileSchema.safeParse(req.body)
        if (!parsed.success) {
            throw new HttpError(JSON.stringify(parsed.error.flatten().fieldErrors), 400)
        }

        const { phone, city, district, default_address } = parsed.data
        const userId = req.user!.userId

        await withTransaction(async (client) => {
            if (phone) {
                const current = await client.query(
                    `Select phone From users Where id = $1 For Update`,
                    [userId]
                )

                if (current.rows[0]?.phone !== phone) {
                    await client.query(
                        `Update users Set phone = $1, updated_at = NOW() Where id = $2`,
                        [phone, userId]
                    )
                    await client.query(
                        `Update customer_profiles Set is_phone_verified = false Where user_id = $1`,
                        [userId]
                    )
                }
            }

            // `||` not `??`: an empty string must keep the old value, like undefined does
            const r = await client.query(
                `Update customer_profiles
                Set city            = coalesce($1, city),
                    district        = coalesce($2, district),
                    default_address = coalesce($3, default_address),
                    updated_at      = NOW()
                Where user_id = $4`,
                [city || null, district || null, default_address || null, userId]
            )

            if (r.rowCount === 0) {
                throw new HttpError('Profile not found', 404)
            }
        })

        res.status(200).json({ message: 'Profile updated successfully' })
    } catch (err) {
        next(err)
    }
}
export default getCustomers