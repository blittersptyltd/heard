import 'server-only'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { createTransport } from 'nodemailer'
import { z } from 'zod'
import { publicAddress } from './public-address'
import type { DeliveryResult, Message } from './delivery'

const login = z
  .object({
    user: z
      .string()
      .trim()
      .min(1)
      .max(320)
      .regex(/^[^\r\n\0]+$/),
    pass: z
      .string()
      .min(1)
      .max(1024)
      .regex(/^[^\r\n\0]+$/),
  })
  .strict()
const settings = z
  .object({
    host: z
      .string()
      .trim()
      .toLowerCase()
      .max(253)
      .pipe(z.hostname())
      .refine((host) => !isIP(host)),
    port: z.number().int().min(1).max(65535),
    security: z.enum(['starttls', 'tls']),
    auth: login.optional(),
  })
  .strict()
type Settings = z.infer<typeof settings>

function approvedEndpoint({ host, port }: Settings) {
  return process.env.HEARD_SMTP_ENDPOINT?.trim().toLowerCase() === host + ':' + port
}

export function smtpSettings(input: unknown) {
  const parsed = settings.safeParse(input)
  if (!parsed.success) throw Error('Check the SMTP hostname, port and login details.')
  const config = parsed.data
  if (
    !approvedEndpoint(config) &&
    (!config.host.includes('.') || ![25, 465, 587, 2525].includes(config.port))
  )
    throw Error(
      'Use a public mail hostname and port 25, 465, 587 or 2525, or configure HEARD_SMTP_ENDPOINT on the server.',
    )
  if (config.port === 465 && config.security !== 'tls') throw Error('Use direct TLS on port 465.')
  return config
}

export async function sendSmtp(
  sender: string,
  key: string,
  message: Message,
): Promise<DeliveryResult> {
  const config = smtpSettings(JSON.parse(key))
  const { host, port, security, auth } = config
  const addresses = await lookup(host, { all: true }).catch(() => null)
  if (!addresses?.length)
    return {
      status: 'failed',
      result: 'Could not resolve the SMTP hostname. Check the hostname and DNS.',
    }
  // Pin the connection to the validated address, retaining the hostname for TLS.
  const target = addresses.find((a) => a.family === 4) ?? addresses[0]
  if (!target || (!approvedEndpoint(config) && addresses.some((a) => !publicAddress(a.address))))
    return {
      status: 'failed',
      result:
        'For a private mail server, set HEARD_SMTP_ENDPOINT to the exact hostname and port on the Heard server.',
    }
  const transport = createTransport({
    host: target.address,
    port,
    secure: security === 'tls',
    requireTLS: security === 'starttls',
    tls: { servername: host, minVersion: 'TLSv1.2', rejectUnauthorized: true },
    auth,
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 10000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
  })
  try {
    const info = await transport.sendMail({
      from: { name: message.fromName ?? '', address: sender },
      to: { name: '', address: message.to },
      replyTo: message.replyTo,
      subject: message.subject,
      text: message.text,
      html: message.html,
    })
    if (info.accepted.length === 1)
      return {
        status: 'accepted',
        result: 'Mail server accepted the message. Delivery is not yet confirmed.',
      }
    return { status: 'failed', result: 'The mail server rejected the recipient.' }
  } catch (error) {
    // Never include the SMTP transcript, login, or recipient in a delivery check.
    const { code, responseCode } = error as { code?: string; responseCode?: number }
    if (code === 'EAUTH')
      return { status: 'failed', result: 'SMTP login failed. Check the username and password.' }
    if (code === 'ETLS')
      return {
        status: 'failed',
        result: 'TLS negotiation failed. Check the hostname, certificate, port and security mode.',
      }
    if (code === 'ECONNECTION' || code === 'EDNS')
      return {
        status: 'failed',
        result: 'Could not connect to the mail server. Check its hostname and port.',
      }
    if (responseCode && responseCode >= 400 && responseCode < 600)
      return {
        status: 'failed',
        result: 'Mail server rejected the request (SMTP ' + responseCode + ').',
      }
    throw error
  } finally {
    transport.close()
  }
}
