import { Request, Response, NextFunction } from 'express';
import { query, withTransaction } from '@db'
import { jobRequestSchema } from '@validators/job.validator';
import HttpError  from '@utils/http-error'

// --------- CREATE JOB -------------------------------------------------

export const createJob = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
        const parsed = jobRequestSchema.safeParse(req.body)

        if(!parsed.success) {
            const errors = parsed.error.flatten().fieldErrors
            throw new HttpError(JSON.stringify(errors), 400)
        }

        const { category_id, title, description, budget_max, budget_min, city, district, preferred_date, preferred_time } = parsed.data

        
        const customer_id = req.user!.userId

        const category = await query(
            `Select id 
                From service_categories 
                Where id = $1 
                AND is_active = true`,
            [category_id]
        )

        if (category.rows.length === 0) {
            throw new HttpError('Category not found', 404)
        }
     
        const jobResult = await query(
            `Insert into job_requests
                ( customer_id, category_id, title, 
                description, budget_min, budget_max, city, 
                district, preferred_date, preferred_time )

            Values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)

            Returning id, customer_id, category_id, title, 
                      description, budget_min, budget_max, city, 
                      district, preferred_date, preferred_time, 
                      status, created_at, updated_at`,

            [
                customer_id, category_id, title, 
                description, budget_min ?? null, budget_max ?? null, 
                city, district ?? null , preferred_date ?? null, preferred_time ?? null
            ]
        )

      
        
        res.status(201).json({
            message: 'Job request created successfully',
            job: jobResult.rows[0]
        })
    } catch (err) {
        next(err)
    }
}

// --------------- GET ALL OPEN JOBS (with pagination) ------------------------------------------------

export const getAllJobs = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    
    try {
        const page = Number(req.query.page) || 1
        const limit = Number(req.query.limit) || 10
        const offset = (page - 1) * limit

        const result = await query(
            `Select 
                jr.id, jr.title, jr.description, jr.budget_min, jr.budget_max, 
                jr.city, jr.district, jr.preferred_date, jr.preferred_time, 
                jr.created_at, jr.updated_at, jr.category_id, jr.status,
                (Select COALESCE(jsonb_agg(ji.image_url Order By ji.created_at), '[]'::jsonb)
                    From job_images ji
                    Where ji.job_request_id = jr.id
                    And ji.phase = 'before' And ji.visibility = 'public') AS images,
                sc.name AS category_name
            From job_requests jr
            Join service_categories sc ON sc.id = jr.category_id
            Where jr.status = 'open'
            Order by jr.created_at DESC
            Limit $1 offset $2`,
            [limit, offset]
        )

        res.status(200).json({
            jobs: result.rows,
            count: result.rowCount,
            page,
            limit
        })

    } catch (err) {
        next(err)
    }
}

// ------------- GET CUSTOMER'S OWN JOBS --------------------------------------------------

export const getJobForCustomer = async (req: Request, res: Response, next: NextFunction): Promise<void> => {

    const customer_id = req.user?.userId
    try {
        const result = await query(
            `SELECT
                jr.id, jr.customer_id, jr.category_id, sc.name AS category_name,
                jr.title, jr.description, jr.budget_min, jr.budget_max,
                jr.city, jr.district, jr.preferred_date, jr.preferred_time,
                jr.status, jr.created_at, jr.updated_at,
                COUNT(q.id) FILTER (WHERE q.status <> 'withdrawn')::int AS quote_count,
                COUNT(q.id) FILTER (WHERE q.status = 'pending')::int    AS pending_count,
                MIN(q.price) FILTER (WHERE q.status = 'pending')::float8 AS lowest_price,
                b.id AS booking_id,
                (Select COALESCE(json_agg(ji.image_url Order By ji.created_at), '[]'::json)
                    From job_images ji
                    Where ji.job_request_id = jr.id
                    And ji.phase = 'before' And ji.visibility = 'public') AS images
            FROM job_requests jr
            JOIN service_categories sc ON sc.id = jr.category_id
            LEFT JOIN quotes q   ON q.job_request_id = jr.id
            LEFT JOIN bookings b ON b.job_request_id = jr.id AND b.status <> 'cancelled'
            WHERE jr.customer_id = $1
            GROUP BY jr.id, sc.name, b.id
            ORDER BY jr.created_at DESC`,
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

// ------------- GET JOB BY ID ---------------------------------------------

export const getJobById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    
    const { jobId } = req.params;

    try {
  
        const result = await query(
            `SELECT
                jr.id, jr.customer_id, jr.category_id, jr.title, jr.description,
                jr.budget_min, jr.budget_max, jr.city, jr.district,
                jr.preferred_date, jr.preferred_time, jr.status,
                jr.selected_quote_id, jr.created_at, jr.updated_at,
                sc.name                       AS category_name,
                u.full_name                   AS customer_name,
                u.created_at                  AS customer_since,
                cp.average_rating,
                cp.total_reviews,
                cp.total_completed_bookings,
                cp.total_cancelled_bookings,
                cp.is_phone_verified,
                (Select COALESCE(json_agg(ji.image_url Order By ji.created_at), '[]'::json)
                    From job_images ji
                    Where ji.job_request_id = jr.id
                    And ji.phase = 'before' And ji.visibility = 'public') AS images
            FROM job_requests jr
            JOIN service_categories sc    ON sc.id = jr.category_id
            JOIN users u                  ON u.id = jr.customer_id
            LEFT JOIN customer_profiles cp ON cp.user_id = jr.customer_id
            WHERE jr.id = $1`,
            [jobId]
        )

        if (result.rows.length === 0) {
            throw new HttpError('Job not found', 404)
        }

        // Number of quotes already on this job ( competition indicatior )
        const countResult = await query(
            `Select COUNT(*)::int AS quote_count
            From quotes
            Where job_request_id = $1 AND status != 'withdrawn'`,
            [jobId]
        )

        // This provider's own quote, if they already sent one
        let myQuote = null
        if (req.user!.role === 'provider') {
            const q = await query(
                `Select id, price, estimated_time, message, status
                From quotes
                Where job_request_id = $1 AND provider_id = $2`,
                [jobId, req.user!.userId]
            )
            myQuote = q.rows[0] ?? null
        }

        res.status(200).json({
            job: result.rows[0],
            quote_count: countResult.rows[0].quote_count,
            my_quote: myQuote,
        })

    } catch (err) {
        next(err)
    }
}

export const cancelJob = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
        const {jobId} = req.params
        const customer_id = req.user!.userId

        const result = await query(
            `Select id, customer_id, status 
             From job_requests
             Where id = $1`,
             [jobId]
        )

        if (result.rows.length === 0) throw new HttpError('Job not found', 404)

        const job = result.rows[0]
        if(job.customer_id !== customer_id) throw new HttpError('Not authorized', 403)

        if (job.status === 'cancelled') throw new HttpError('Job is already cancelled', 400)
        
        if(!['open', 'quoted'].includes(job.status)) {
            throw new HttpError('This job already has booking. Cancel the booking instead.', 409)
        }

        await withTransaction(async ( client ) => {
            await client.query(
                `Update job_requests
                 Set status = 'cancelled', 
                 selected_quote_id = NULL,
                 updated_at = NOW()
                 Where id = $1`,
                 [jobId]
            )

            // Providers should see their pending quotes closed, not hanging
            await client.query(
                `Update quotes
                 Set status = 'rejected',
                 updated_at = NOW()
                 Where job_request_id = $1 AND status = 'pending'`,
                 [jobId]
            )
        })
        res.status(200).json({
            message: 'Job cancelled'
        })
    } catch (err) {
        next(err)
    }
}