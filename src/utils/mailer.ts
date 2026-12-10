import nodemailer from "nodemailer";

export async function sendMail(to: string, subject: string, text: string): Promise<void> {
    if (!process.env.SMTP_HOST) {
        console.log(`\n[mail:dev] To: ${to}\nSubject: ${subject}\n\n${text}\n`)
        return
    }
    const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT ?? 587),
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    })
    await transporter.sendMail({
        from: process.env.MAIL_FROM ?? 'HelpNear <no-reply@helpnear.app>',
        to, subject, text,
    })
}