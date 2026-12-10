import { Request, Response, NextFunction } from "express";
import { query } from "@db";
import HttpError from "@utils/http-error";
import { poolHelpNear } from "@db/pool";


const UUID = /^[0-9a-f-]{36}$/i

// OVERVIEW
export const getOverview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {

    try {
        // The queries do not depend on each other, so run them in parallel
        const [users, jobs, quotes, reports, pendingProviders, signups, categories, districts] = await Promise.all([
            query(
                `Select 
                    Count(*) Filter (Where role = 'customer')::int AS customers,
                    Count(*) Filter (Where role = 'provider')::int AS providers,
                    Count(*) Filter (Where created_at > NOW() - Interval '7 days')::int AS new_this_week,
                    Count(*) Filter (Where is_active = false)::int AS suspended
                From users 
                Where role <> 'admin' `
            ),
            query(`Select status, Count(*)::int AS count From job_requests Group by status`),
            query(
                `Select 
                    Count(*) Filter (Where status <> 'withdrawn')::int AS total,
                    Count(*) Filter (Where status = 'accepted')::int AS accepted
                From quotes`
            ),
            query(`Select Count(*)::int AS open From reports WHere status IN ('open', 'reviewing')`),
            query(`Select Count(*)::int AS pending From provider_profiles Where is_verified = false`),
            query(
                `SELECT to_char(d, 'YYYY-MM-DD') AS day, COUNT(u.id)::int AS count
                    FROM generate_series(CURRENT_DATE - INTERVAL '13 days', CURRENT_DATE, '1 day') d
                    LEFT JOIN users u ON u.created_at::date = d::date AND u.role <> 'admin'
                    GROUP BY d ORDER BY d`
            ),
            query(
                `Select sc.name, Count(*)::int AS count
                 From job_requests jr Join service_categories sc ON sc.id = jr.category_id
                 Group by sc.name Order by count DESC LIMIT 5`
            ),
            query(
                `Select city, district, Count(*)::int AS count
                From job_requests Group by city, district Order by count DESC LIMIT 5`
            ),
        ])

        const q = quotes.rows[0]

        res.status(200).json({
            users: users.rows[0],
            // [{ status: 'open', count:3},...] becomes { open: 3, ...}
            jobs_by_status: Object.fromEntries(jobs.rows.map(r => [r.status, r.count])),
            quotes: {
                total: q.total,
                accepted: q.accepted,
                conversion_rate: q.total > 0 ? Math.round((q.accepted / q.total) * 100) : null, 
            },
            open_reports: reports.rows[0].open,
            providers_pending_verification: pendingProviders.rows[0].pending,
            signups_last_14_days: signups.rows,
            top_categories: categories.rows,
            top_districts: districts.rows,
        })
    } catch (err) {
        next(err)
    }
}

// LIST OF USERS
export async function listUsers(req: Request, res: Response, next: NextFunction) {
    try {
        const page = Math.max(1, Number(req.query.page) || 1)
        const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20))
        const offset = (page - 1) * limit

        const role = ['customer', 'provider', 'admin'].includes(String(req.query.role))
            ? String(req.query.role)
            : null
        const status = req.query.status === 'suspended' ? false : req.query.status === 'active' ? true : null
        const q = String(req.query.q ?? '').trim()
        const search = q ? `%${q}%` : null

        const { rows } = await poolHelpNear.query(
            `Select u.id, u.full_name, u.email, u.role, u.is_active, u.created_at,
                Count(*) Over()::int AS total
            From users u
            Where ($1::text IS NULL OR u.role = $1)
                AND ($2::boolean IS NULL OR u.is_active = $2)
                AND ($3::text IS NULL OR u.full_name ILIKE $3 Or u.email ILIKE $3)
            Order by u.created_at DESC
            Limit $4 Offset $5`,
            [role, status, search, limit, offset],
        )

        const total = rows[0]?.total ?? 0
        res.json({
            data: rows.map(({ total: _t, ...u}) => u),
            page,
            limit,
            total,
            total_pages: Math.max(1, Math.ceil(total / limit)),
        })
    } catch (err) {
        next(err)
    }
}

// USER STATUS
export async function setUserStatus(req: Request, res: Response, next: NextFunction) {
    try {
        const { userId } = req.params
        const { is_active } = req.body
        if (typeof is_active !== 'boolean') throw new HttpError('is_active must be boolean', 400)
        if (userId === req.user!.userId) throw new HttpError('You cannot change your own status', 400)

        if (!UUID.test(userId)) throw new HttpError('Invalid user id', 400)
            
        const { rows } = await poolHelpNear.query(
            `Update users Set is_active = $1
             Where id = $2 AND role <> 'admin'
             Returning id, full_name, email, role, is_active`,
             [is_active, userId]
        )

        if (!rows[0]) throw new HttpError('User not found or cannot be changed', 404)

        res.json(rows[0])
    } catch (err) {
        next(err)
    }
}


// PROVIDERS LIST

export async function listProviders(req: Request, res: Response, next: NextFunction) {
    try {
        const page = Math.max(1, Number(req.query.page) || 1)
        const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 15))
        const offset = (page - 1) * limit

        // 'pending' (default) | 'verified' | 'all'
        const verified =
            req.query.status === 'verified' ? true :
            req.query.status === 'all' ? null : false

        const { rows } = await query(
            `Select pp.id, pp.user_id, u.full_name, u.email, u.is_active, u.created_at,
                    pp.bio, pp.experience_years, pp.is_verified,
                    COALESCE((
                        Select array_agg(sc.name Order by sc.name)
                        From provider_categories pc
                        Join service_categories sc ON sc.id = pc.category_id
                        Where pc.provider_profile_id = pp.id
                    ), '{}') AS categories,
                    (Select Count(*)::int From bookings b
                     Where b.provider_id = pp.id AND b.status = 'completed') AS completed_bookings,
                    Count(*) Over()::int AS total
             From provider_profiles pp
             Join users u ON u.id = pp.user_id
             Where ($1::boolean IS NULL OR pp.is_verified = $1)
             Order by u.created_at ASC
             Limit $2 Offset $3`,
            [verified, limit, offset],
        )

        const total = rows[0]?.total ?? 0
        res.json({
            data: rows.map(({ total: _t, ...p }) => p),
            page, limit, total,
            total_pages: Math.max(1, Math.ceil(total / limit)),
        })
    } catch (err) {
        next(err)
    }
}

// VERIFY PROVIDERS
export async function setProviderVerified(req: Request, res: Response, next: NextFunction) {
    try {
        const { providerId } = req.params
        const { is_verified } = req.body
        if (!/^[0-9a-f-]{36}$/i.test(providerId)) throw new HttpError('Invalid provider id', 400)
        if (typeof is_verified !== 'boolean') throw new HttpError('is_verified must be boolean', 400)

        const { rows } = await query(
            `Update provider_profiles Set is_verified = $1 Where id = $2
             Returning id, is_verified`,
            [is_verified, providerId],
        )
        if (!rows[0]) throw new HttpError('Provider not found', 404)
        res.json(rows[0])
    } catch (err) {
        next(err)
    }
}



export async function listReports(req: Request, res: Response, next: NextFunction) {
    try {
        const page = Math.max(1, Number(req.query.page) || 1)
        const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 15))
        const offset = (page - 1) * limit

        // tab name -> list of statuses; null means "no filter"
        const groups: Record<string, string[] | null> = {
            active: ['open', 'reviewing'],
            resolved: ['resolved'],
            dismissed: ['dismissed'],
            all: null,
        }

        const tab = String(req.query.status)
        const statuses = Object.keys(groups).includes(tab) ? groups[tab] : groups.active

        const { rows } = await query(
            `Select 
                r.id, r.reason, r.status, r.admin_note, r.created_at, r.resolved_at, r.booking_id,
                r.reporter_id, ru.full_name AS reporter_name, ru.role AS reporter_role, 
                r.target_user_id, tu.full_name AS target_name,
                tu.role AS target_role, tu.is_active AS target_is_active,
                Count(*) Over()::int AS total
            From reports r
            Join users ru ON ru.id = r.reporter_id
            left Join users tu ON tu.id = r.target_user_id
            Where ($1::text[] IS NULL OR r.status = ANY($1))
            Order by r.created_at DESC
            Limit $2 Offset $3`,
            [statuses, limit, offset]
        )

        const total = rows[0]?.total ?? 0
        res.json({
            data: rows.map(({ total: _t, ...r }) => r),
            page, limit, total,
            total_pages: Math.max(1, Math.ceil(total / limit)),
        })
    } catch (err) {
        next(err)
    }
}


export async function updateReport(req: Request, res: Response, next: NextFunction) {
    try {
        const { reportId } = req.params
        const { status, admin_note } = req.body
        if(!UUID.test(reportId)) throw new HttpError('Invalid report id', 400)
        if(!['open', 'reviewing', 'resolved', 'dismissed'].includes(status)) {
            throw new HttpError('Invalid status', 400)
        }
        const note = typeof admin_note === 'string' && admin_note.trim() ? admin_note.trim().slice(0, 1000) : null

        const { rows } = await query(
            `Update reports
             Set status = $1::text,
                admin_note = COALESCE($2, admin_note),
                resolved_at = CASE WHEN $1::text IN ('resolved', 'dismissed') THEN NOW() ELSE NULL END
            Where id = $3 
            Returning id, status, admin_note, resolved_at`,
            [status, note, reportId],
        )
        if (!rows[0]) throw new HttpError('Report not found', 404)
        
        res.json(rows[0])
    } catch (err) {
        next(err)
    }
}