import { Request, Response, NextFunction } from "express";
import { query } from "@db";
import HttpError from "@utils/http-error";

const UUID = /^[0-9a-f-]{36}$/i

export async function createReport(req: Request, res: Response, next: NextFunction) {
    try {
        const { userId, role } = req.user!
        if (role === 'admin') throw new HttpError('Admins cannot file reports', 403)
        
        const { booking_id, reason } = req.body
        const text = typeof reason === 'string' ? reason.trim() : ''
        if (typeof booking_id !== 'string' || !UUID.test(booking_id)) throw new HttpError('Invalid booking id', 400)
        if (text.length < 10 || text.length > 1000) {
            throw new HttpError('Please describe the problem in 10 to 1000 characters', 400)
        } 

        // ASSUMPTION: booking_id = user.id and bookings.provider_id = provider_profiles_id
        // If your bookings.customer_id points at customer_profiles, join it the same way as provider_profiles.

        const { rows } = await query(
            `Select 
                b.customer_id AS customer_user_id, 
                pp.user_id AS customer_user_id
            From bookings b 
            Join provider_profiles pp ON pp.id = b.provider_id
            Where b.id = $1`,
            [booking_id]
        )
        const b = rows[0]
        if (!b) throw new HttpError('Booking not found', 404)
        
        const isCustomer = b.customer_user_id === userId
        const isProvider = b.provider_user_id === userId
        if (!isCustomer && !isProvider) throw new HttpError('You are not part of this booking', 403)

        // The reported person is always the OTHER party. The client never chooses it.
        const targetUserId = isCustomer ? b.provider_user_id : b.customer_user_id

        const dup = await query(
            `Select 1 From reports
            Where reporter_id = $1 AND booking_id = $2 AND status IN ('open', 'reviewing')`,
            [userId, booking_id],
        )
        if (dup.rows.length > 0) throw new HttpError('You already have an open report for this booking', 409)

        const { rows: created} = await query(
            `Insert Into reports (reporter_id, target_user_id, booking_id, reason)
             Values ($1, $2, $3, $4)
             Returning id, status, created_at`,
             [userId, targetUserId, booking_id, text]
        )
        res.status(201).json(created[0])
    } catch (err) {
        next(err)
    }
}