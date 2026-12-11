

import { Request, Response, NextFunction } from "express";
import { quoteSchema } from "@validators/quote.validator";
import { query, withTransaction } from "@db";
import HttpError from "@utils/http-error";

// ---------------- MY JOBS THAT HAVE QUOTES (customer) -------------------------------------
/**
 * What: one row per job, with its quote counts and lowest pending price
 * Why GROUP BY: we want one card per job, not one per quote
 * Why the withdrawn filter: the customer never sees withdrawn quotes
 */
export const getCustomerJobsWithQuotes = async (req: Request, res: Response, next: NextFunction): Promise<void> => {

    try {
        const customer_id = req.user!.userId

        const result = await query(
            `Select
                jr.id, jr.title, jr.city, jr.district, jr.status,
                jr.budget_min, jr.budget_max, jr.created_at,
                Count(q.id)::int                                     AS quote_count,
                Count(q.id) Filter (Where q.status = 'pending')::int AS pending_count,
                Min(q.price) Filter (Where q.status = 'pending')     AS lowest_price,
                Max(q.created_at)                                    AS latest_quote_at,
                (Select COALESCE(json_agg(ji.image_url Order By ji.created_at), '[]'::json)
                    From job_images ji
                    Where ji.job_request_id = jr.id
                    And ji.phase = 'before' And ji.visibility = 'public') AS images
            From job_requests jr
            Join quotes q ON q.job_request_id = jr.id AND q.status <> 'withdrawn'
            Where jr.customer_id = $1
            Group by jr.id
            Order by latest_quote_at DESC`,
            [customer_id]
        )

        res.status(200).json({
            jobs: result.rows,
            count: result.rowCount
        })
    } catch (err) {
        next(err)
    }
}

// ---------------- SUBMIT QUOTE -------------------------------------
/**
 * What: provider sends a quote on a job
 * Why withTransaction: the quote insert and the job status update
 *      must succeed or fail together
 */
export const submitQuote = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
        // VALIDATE WITH QUOTESCHEMA
        const parsed = quoteSchema.safeParse(req.body)

        if (!parsed.success) {
            const error = parsed.error.flatten().fieldErrors
            throw new HttpError(JSON.stringify(error), 400)
        }

        const { price, message, estimated_time } = parsed.data

        const provider_id = req.user!.userId
        const { jobId } = req.params

        // CHECK JOB EXISTS AND IS STILL ACCEPTING QUOTES
        const jobResult = await query(
            `Select id, customer_id, status
            From job_requests
            Where id = $1`,
            [jobId]
        )

        if (jobResult.rows.length === 0) {
            throw new HttpError('Job not found', 404)
        }

        const job = jobResult.rows[0]

        // Without this check a provider could quote a booked job
        // and flip it back to 'quoted'
        if (!['open', 'quoted'].includes(job.status)) {
            throw new HttpError('Job is not accepting quotes', 400)
        }

        // CHECK PROVIDER HAS NOT ALREADY QUOTED THIS JOB
        const existing = await query(
            `Select id
            From quotes
            Where job_request_id = $1
            AND provider_id = $2`,
            [jobId, provider_id]
        )

        if (existing.rows.length > 0) {
            throw new HttpError('You have already submitted a quote for this job', 409)
        }

        // INSERT QUOTE + UPDATE JOB STATUS (ATOMIC)
        const quote = await withTransaction(async (client) => {
            const r = await client.query(
                `Insert into quotes
                    (job_request_id, provider_id, price, message, estimated_time)
                Values ($1, $2, $3, $4, $5)
                Returning
                    id, job_request_id, provider_id,
                    price, message, estimated_time,
                    status, created_at, updated_at`,
                [jobId, provider_id, price, message ?? null, estimated_time ?? null]
            )

            await client.query(
                `Update job_requests
                Set status = 'quoted', updated_at = NOW()
                Where id = $1`,
                [jobId]
            )

            return r.rows[0]
        })

        res.status(201).json({
            message: 'Quote submitted successfully',
            quote
        })

    } catch (err) {
        next(err)
    }
}


// ---------------- GET JOB QUOTES (customer) -------------------------------------

export const getJobQuotes = async (req: Request, res: Response, next: NextFunction): Promise<void> => {

    try {
        const { jobId } = req.params
        const customer_id = req.user!.userId

        const jobResult = await query(
            `Select id, customer_id
            From job_requests
            Where id = $1`,
            [jobId]
        )

        if (jobResult.rows.length === 0) {
            throw new HttpError('Job not found', 404)
        }

        // Only the job owner can see its quotes
        if (jobResult.rows[0].customer_id !== customer_id) {
            throw new HttpError('Not authorized', 403)
        }

        // GET QUOTES WITH PROVIDER INFO
        const quoteResult = await query(
            `Select
                q.id, q.price, q.message, q.estimated_time,
                q.status, q.created_at,
                u.id AS provider_user_id,
                u.full_name AS provider_name,
                pp.city AS provider_city,
                pp.district AS provider_district,
                pp.total_reviews AS provider_reviews,
                pp.average_rating, pp.completed_jobs,
                pp.is_verified
            From quotes q
            Join users u ON u.id = q.provider_id
            Join provider_profiles pp ON pp.user_id = q.provider_id
            Where q.job_request_id = $1
            Order by q.created_at ASC`,
            [jobId]
        )

        res.status(200).json({
            quotes: quoteResult.rows,
            count: quoteResult.rowCount
        })
    } catch (err) {
        next(err)
    }
}


// ---------------- GET PROVIDER QUOTES -------------------------------------

export const getProviderQuotes = async (req: Request, res: Response, next: NextFunction): Promise<void> => {

    try {
        const provider_id = req.user!.userId

        const result = await query(
            `Select
                q.id, q.price, q.message, q.estimated_time,
                q.status, q.created_at,
                jr.id AS job_id,
                jr.title, jr.description, jr.budget_min, jr.budget_max,
                jr.city, jr.district,
                jr.status AS job_status,
                u.full_name AS customer_name,
                (Select COALESCE(json_agg(ji.image_url Order By ji.created_at), '[]'::json)
                    From job_images ji
                    Where ji.job_request_id = jr.id
                    And ji.phase = 'before' And ji.visibility = 'public') AS images
            From quotes q
            Join job_requests jr ON jr.id = q.job_request_id
            Join users u ON u.id = jr.customer_id
            Where q.provider_id = $1
            Order by q.created_at DESC`,
            [provider_id]
        )

        res.status(200).json({
            quotes: result.rows,
            count: result.rowCount
        })

    } catch (err) {
        next(err)
    }
}


// ------------------ WITHDRAW QUOTE ----------------------------------
/**
 * What: provider withdraws their own pending quote
 * Why withTransaction: the quote and the job status change together
 */
export const withDrawQuote = async (req: Request, res: Response, next: NextFunction): Promise<void> => {

    try {
        const { quoteId } = req.params
        const provider_id = req.user!.userId

        const quoteResult = await query(
            `Select id, job_request_id, provider_id, status
            From quotes
            Where id = $1`,
            [quoteId]
        )

        if (quoteResult.rows.length === 0) {
            throw new HttpError('Quote not found', 404)
        }

        const quote = quoteResult.rows[0]

        // OWNERSHIP CHECK: only the quote's owner can withdraw it
        if (quote.provider_id !== provider_id) {
            throw new HttpError('Not authorized', 403)
        }

        // CAN ONLY WITHDRAW PENDING QUOTES
        if (quote.status !== 'pending') {
            throw new HttpError('Only pending quotes can be withdrawn', 400)
        }

        const withdrawn = await withTransaction(async (client) => {
            const r = await client.query(
                `Update quotes
                Set status = 'withdrawn', updated_at = NOW()
                Where id = $1
                Returning id, status, updated_at`,
                [quoteId]
            )

            // If no pending quotes are left, the job goes back to 'open'
            await client.query(
                `Update job_requests
                Set status = 'open', updated_at = NOW()
                Where id = $1
                AND status = 'quoted'
                AND NOT EXISTS (
                    Select 1 From quotes
                    Where job_request_id = $1 AND status = 'pending'
                )`,
                [quote.job_request_id]
            )

            return r.rows[0]
        })

        res.status(200).json({
            message: 'Quote withdrawn successfully',
            quote: withdrawn
        })

    } catch (err) {
        next(err)
    }
}


// -------------------- ACCEPT QUOTE -----------------------------------
/**
 * What: customer accepts a quote -> creates booking + conversation
 * Why withTransaction: 5 operations must ALL succeed or ALL rollback
 */
export const acceptQuote = async (req: Request, res: Response, next: NextFunction): Promise<void> => {

    try {
        const { quoteId } = req.params
        const customer_id = req.user!.userId

        // GET QUOTE
        const quoteResult = await query(
            `Select
                q.id, q.job_request_id, q.provider_id, q.status, q.price,
                jr.customer_id, jr.status AS job_status
            From quotes q
            Join job_requests jr ON jr.id = q.job_request_id
            Where q.id = $1`,
            [quoteId]
        )

        if (quoteResult.rows.length === 0) {
            throw new HttpError('Quote not found', 404)
        }

        const quote = quoteResult.rows[0]

        // OWNERSHIP FIRST: a stranger must not learn anything about the job's state
        if (quote.customer_id !== customer_id) {
            throw new HttpError('Not authorized', 403)
        }

        // VALIDATE STATUS
        if (quote.status === 'accepted') {
            throw new HttpError('Quote already accepted', 400)
        }
        if (quote.status !== 'pending') {
            throw new HttpError('Only pending quotes can be accepted', 400)
        }
        if (quote.job_status !== 'open' && quote.job_status !== 'quoted') {
            throw new HttpError('Job is no longer accepting quotes', 400)
        }

        // RUN ALL OPERATIONS ATOMICALLY
        const booking = await withTransaction(async (client) => {

            // LOCK THE JOB ROW, THEN CHECK AGAIN
            // Two fast clicks (or two tabs) can both pass the checks above.
            // FOR UPDATE makes the second request wait, then it sees 'booked' and fails.
            const locked = await client.query(
                `Select status From job_requests
                Where id = $1
                For Update`,
                [quote.job_request_id]
            )

            if (!['open', 'quoted'].includes(locked.rows[0].status)) {
                throw new HttpError('Job is no longer accepting quotes', 400)
            }

            // 1: ACCEPT THIS QUOTE
            await client.query(
                `Update quotes Set status = 'accepted', updated_at = NOW()
                Where id = $1`,
                [quoteId]
            )

            // 2: REJECT ALL OTHER QUOTES FOR THIS JOB
            // Parameter order must match the placeholders: $1 = job, $2 = quote
            await client.query(
                `Update quotes Set status = 'rejected', updated_at = NOW()
                Where job_request_id = $1 AND id != $2 AND status = 'pending`,
                [quote.job_request_id, quoteId]
            )

            // 3: UPDATE JOB STATUS + SELECTED QUOTE
            await client.query(
                `Update job_requests
                Set status = 'booked',
                    selected_quote_id = $1,
                    updated_at = NOW()
                Where id = $2`,
                [quoteId, quote.job_request_id]
            )

            // 4: CREATE BOOKING
            const bookingResult = await client.query(
                `Insert into bookings
                    (job_request_id, customer_id, provider_id, accepted_quote_id)
                Values ($1, $2, $3, $4)
                Returning
                    id, job_request_id, customer_id,
                    provider_id, accepted_quote_id, status, created_at`,
                [quote.job_request_id, customer_id, quote.provider_id, quoteId]
            )

            const newBooking = bookingResult.rows[0]

            // 5: CREATE CONVERSATION FOR THIS BOOKING
            await client.query(
                `Insert into conversations (booking_id) Values ($1)`,
                [newBooking.id]
            )

            return newBooking
        })

        res.status(201).json({
            message: 'Quote accepted - booking created',
            booking
        })
    } catch (err) {
        next(err)
    }
}