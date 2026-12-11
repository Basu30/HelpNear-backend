import { v2 as cloudinary } from 'cloudinary'
import { randomUUID } from 'crypto'
import fs from 'fs/promises'
import path from 'path'

export const UPLOAD_DIR = path.join(process.cwd(), 'uploads')

// Checked INSIDE the function (not at the top of the file) because dotenv may not have run yet
// when this module is first imported.
export async function saveImage(buffer: Buffer, ext: string): Promise<string> {
    if (process.env.CLOUDINARY_URL) {
        // cloudinary reads CLOUDINARY_URL by itself
        return new Promise<string>((resolve, reject) => {
            cloudinary.uploader
                .upload_stream({ folder: 'helpnear/jobs', resource_type: 'image' }, (err, result) => {
                    if (err || !result) return reject(err ?? new Error('Upload failed'))
                    resolve(result.secure_url)
                })
                .end(buffer)
        })
    }

    // Dev fallback: our own random name, never the user's file name
    const name = `${randomUUID()}.${ext}`
    await fs.mkdir(path.join(UPLOAD_DIR, 'jobs'), { recursive: true })
    await fs.writeFile(path.join(UPLOAD_DIR, 'jobs', name), buffer)
    return `${process.env.API_PUBLIC_URL ?? 'http://localhost:5000'}/uploads/jobs/${name}`
}


// ======================================================================
// PART 2) NEW FILE: controllers/job_images.controller.ts
// ======================================================================
import { Request, Response, NextFunction } from 'express'
import multer from 'multer'
import { query } from '@db'
import HttpError from '@utils/http-error'
// import { saveImage } from '@utils/storage'   // <- adjust to where you put storage.ts

const UUID = /^[0-9a-f-]{36}$/i
const MAX_FILES = 5
const MAX_BYTES = 5 * 1024 * 1024
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp'])

// 1st line of defence: cheap check of what the browser CLAIMS the file is
const upload = multer({
    storage: multer.memoryStorage(),            // keep in RAM (max 5 x 5MB), then send to storage
    limits: { fileSize: MAX_BYTES, files: MAX_FILES },
    fileFilter: (_req, file, cb) =>
        ALLOWED.has(file.mimetype)
            ? cb(null, true)
            : cb(new HttpError('Only JPG, PNG or WebP images are allowed', 400)),
})

// Wrapper so multer's own errors become clean 400s instead of 500s
export const receiveImages = (req: Request, res: Response, next: NextFunction) => {
    upload.array('images', MAX_FILES)(req, res, (err: unknown) => {
        if (!err) return next()
        if (err instanceof multer.MulterError) {
            const msg =
                err.code === 'LIMIT_FILE_SIZE' ? 'Each image must be 5 MB or smaller'
                : 'You can upload up to 5 images'
            return next(new HttpError(msg, 400))
        }
        next(err)
    })
}

// 2nd line of defence: the browser (or an attacker) can LIE about mimetype, so read the first
// bytes of the file ("magic bytes") and decide the real type ourselves.
function detectImageType(b: Buffer): 'jpg' | 'png' | 'webp' | null {
    if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
    if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
    if (b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp'
    return null
}

// Who is this user for this job?  (shared by upload / list / delete / visibility)
// userId may be null: public visitors who are not logged in.
async function getAccess(jobId: string, userId: string | null, role: string | null) {
    const { rows } = await query(`Select customer_id, status From job_requests Where id = $1`, [jobId])
    const job = rows[0]
    if (!job) throw new HttpError('Job not found', 404)

    let booking: { status: string; is_provider: boolean } | undefined
    if (userId) {
        // The booking of this job that is still alive. Works whether bookings.provider_id stores
        // the user id or the provider_profiles id: we accept either.
        const { rows: b } = await query(
            `Select b.status,
                    (b.provider_id = $2 Or pp.user_id = $2) AS is_provider
             From bookings b
             Left Join provider_profiles pp On pp.id = b.provider_id
             Where b.job_request_id = $1 And b.status <> 'cancelled'`,
            [jobId, userId],
        )
        booking = b[0]
    }

    const isOwner = !!userId && job.customer_id === userId
    const isProvider = !!booking?.is_provider
    const isAdmin = role === 'admin'
    return { job, booking, isOwner, isProvider, isParticipant: isOwner || isProvider || isAdmin }
}

// POST /jobs/:jobId/images   body (multipart): images[] + phase = 'before' | 'after'
export async function uploadJobImages(req: Request, res: Response, next: NextFunction) {
    try {
        const { userId: user_id, role } = req.user!
        const { jobId } = req.params
        if (!UUID.test(jobId)) throw new HttpError('Invalid job id', 400)

        const phase = req.body?.phase === 'after' ? 'after' : 'before'
        const files = (req.files as Express.Multer.File[] | undefined) ?? []
        if (files.length === 0) throw new HttpError('Choose at least one image', 400)

        const { job, booking, isOwner, isProvider } = await getAccess(jobId, user_id, role)
        if (!isOwner && !isProvider) throw new HttpError('Only the customer and the booked provider can add photos', 403)
        if (job.status === 'cancelled') throw new HttpError('This job was cancelled', 400)

        if (phase === 'before') {
            if (job.status === 'completed') throw new HttpError('Before photos cannot be added after the job is completed', 400)
        } else if (!booking || !['in_progress', 'completed'].includes(booking.status)) {
            throw new HttpError('After photos can be added once the work has started', 400)
        }

        const { rows: [c] } = await query(
            `Select count(*)::int AS n From job_images
             Where job_request_id = $1 And phase = $2 And uploaded_by = $3`,
            [jobId, phase, user_id],
        )
        if (c.n + files.length > MAX_FILES) {
            throw new HttpError(`You can add at most ${MAX_FILES} ${phase} photos (you already added ${c.n})`, 400)
        }

        const typed = files.map(f => ({ f, ext: detectImageType(f.buffer) }))
        if (typed.some(t => !t.ext)) throw new HttpError('One of the files is not a real JPG, PNG or WebP image', 400)

        const urls = await Promise.all(typed.map(t => saveImage(t.f.buffer, t.ext!)))

        // The CUSTOMER's before-photos are the job advert -> public.
        // EVERYTHING else starts private (the customer can publish it later).
        const visibility = isOwner && phase === 'before' ? 'public' : 'private'

        const { rows: saved } = await query(
            `Insert Into job_images (job_request_id, image_url, phase, uploaded_by, visibility)
             Select $1, unnest($2::text[]), $3, $4, $5
             Returning id`,
            [jobId, urls, phase, user_id, visibility],
        )
        res.status(201).json({ uploaded: saved.length, visibility })
    } catch (err) {
        next(err)
    }
}

// GET /jobs/:jobId/images   (PUBLIC route: works without login, shows only public photos then)
export async function getJobImages(req: Request, res: Response, next: NextFunction) {
    try {
        const user = req.user                       // undefined for visitors who are not logged in
        const { jobId } = req.params
        if (!UUID.test(jobId)) throw new HttpError('Invalid job id', 400)

        const { isParticipant, isOwner } = await getAccess(jobId, user?.userId ?? null, user?.role ?? null)

        // Participants see everything. Everybody else sees only photos marked public.
        const { rows } = await query(
            `Select ji.id, ji.image_url, ji.phase, ji.visibility, ji.created_at,
                    u.role AS uploader_role,
                    COALESCE(ji.uploaded_by = $2, false) AS can_delete
             From job_images ji
             Left Join users u On u.id = ji.uploaded_by
             Where ji.job_request_id = $1
               And ($3::boolean Or ji.visibility = 'public')
             Order By ji.phase Desc, ji.created_at`,   // 'before' sorts after 'after' alphabetically, so Desc
            [jobId, user?.userId ?? null, isParticipant],
        )
        res.json({ images: rows, is_owner: isOwner })
    } catch (err) {
        next(err)
    }
}

// PATCH /jobs/:jobId/images/:imageId/visibility   body: { visibility: 'public' | 'private' }
// Only the customer who owns the job. This is the customer's consent to show a photo publicly.
export async function setImageVisibility(req: Request, res: Response, next: NextFunction) {
    try {
        const { userId: user_id, role } = req.user!
        const { jobId, imageId } = req.params
        const { visibility } = req.body ?? {}
        if (!UUID.test(jobId) || !UUID.test(imageId)) throw new HttpError('Invalid id', 400)
        if (visibility !== 'public' && visibility !== 'private') throw new HttpError('visibility must be public or private', 400)

        const { isOwner } = await getAccess(jobId, user_id, role)
        if (!isOwner) throw new HttpError('Only the customer who posted the job can change this', 403)

        const { rowCount } = await query(
            `Update job_images Set visibility = $3 Where id = $1 And job_request_id = $2`,
            [imageId, jobId, visibility],
        )
        if (!rowCount) throw new HttpError('Photo not found', 404)
        res.json({ ok: true, visibility })
    } catch (err) {
        next(err)
    }
}

// DELETE /jobs/:jobId/images/:imageId   (only the person who uploaded it)
export async function deleteJobImage(req: Request, res: Response, next: NextFunction) {
    try {
        const { userId: user_id } = req.user!
        const { jobId, imageId } = req.params
        if (!UUID.test(jobId) || !UUID.test(imageId)) throw new HttpError('Invalid id', 400)

        const { rowCount } = await query(
            `Delete From job_images Where id = $1 And job_request_id = $2 And uploaded_by = $3`,
            [imageId, jobId, user_id],
        )
        if (!rowCount) throw new HttpError('Photo not found', 404)
        // NOTE: the file itself stays in storage. For a portfolio that is fine; a real product
        // would also delete it from Cloudinary (needs the public_id saved in the table).
        res.json({ ok: true })
    } catch (err) {
        next(err)
    }
}

// GET /providers/:providerId/portfolio   (PUBLIC: finished-work photos the customers approved)
// providerId = the PROVIDER'S USER id (the same id as GET /providers/:providerId, which looks up users.id)
export async function getProviderPortfolio(req: Request, res: Response, next: NextFunction) {
    try {
        const { providerId } = req.params
        if (!UUID.test(providerId)) throw new HttpError('Invalid provider id', 400)

        const { rows } = await query(
            `Select ji.id, ji.image_url, jr.title, jr.city, sc.name AS category_name, b.completed_at
             From job_images ji
             Join job_requests jr On jr.id = ji.job_request_id
             Join bookings b On b.job_request_id = jr.id And b.status = 'completed'
             Join provider_profiles pp On (pp.id = b.provider_id Or pp.user_id = b.provider_id)
             Left Join service_categories sc On sc.id = jr.category_id
             Where pp.user_id = $1
               And ji.uploaded_by = pp.user_id          -- only photos THIS provider took
               And ji.phase = 'after'
               And ji.visibility = 'public'             -- and the customer approved
             Order By b.completed_at Desc, ji.created_at
             Limit 24`,
            [providerId],
        )
        res.json({ photos: rows })
    } catch (err) {
        next(err)
    }
}


