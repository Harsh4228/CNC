// Platform e-mails (sign-up received, approved, rejected, suspended). Without SMTP_HOST they are only logged, so
// a sign-up never fails because mail is not set up. Sending never throws into the caller.
import nodemailer from 'nodemailer'
import { env } from '@/config/env'
import { getPlatformBrand, DEFAULT_PLATFORM_NAME } from './branding'

const transport = env.SMTP_HOST
  ? nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  })
  : null

const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export interface MailAttachment { filename: string; content: Buffer; contentType: string }
export interface Mail { to: string | string[]; subject: string; lines: string[]; attachments?: MailAttachment[] }

/** True when mail really leaves the server (SMTP set up); otherwise sendMail only logs. */
export const mailConfigured = () => !!transport

/** Returns true when the mail was handed to the SMTP server (false: not configured, no recipient, or it failed). */
export const sendMail = async ({ to, subject, lines: body, attachments }: Mail): Promise<boolean> => {
  const recipients = (Array.isArray(to) ? to : to.split(',')).map(s => s.trim()).filter(Boolean)
  if (!recipients.length) return false
  // Every e-mail is signed with the product's name (Super admins → Branding)
  const brand = await getPlatformBrand().catch(() => ({ name: DEFAULT_PLATFORM_NAME }))
  const lines = [...body, '', `— ${brand.name}`]
  if (!transport) {
    console.log(`[mail] (SMTP not configured) to ${recipients.join(', ')}: ${subject}\n  ${lines.join('\n  ')}`)
    return false
  }
  try {
    await transport.sendMail({
      from: env.EMAIL_FROM,
      to: recipients,
      subject,
      text: lines.join('\n'),
      html: `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.5">${lines.map(l => `<p style="margin:0 0 8px">${escape(l)}</p>`).join('')}</div>`,
      attachments,
    })
    return true
  } catch (err) {
    console.error(`[mail] sending "${subject}" to ${recipients.join(', ')} failed:`, err)
    return false
  }
}
