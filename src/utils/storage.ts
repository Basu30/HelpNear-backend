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
