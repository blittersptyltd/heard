import 'server-only'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { isEmailProvider, regions, type DeliveryProvider } from '../delivery-providers'
import { kudosityAuthorization, kudositySendRejection } from './kudosity'
import { sendSmtp, smtpSettings } from './smtp'
import { postRelay, relayUrl } from './delivery-relay'

type Settings = {
  provider: DeliveryProvider
  smtp?: unknown
  apiKey?: string
  identifier?: string
  region?: string
}
export function providerCredentials({ provider, apiKey, identifier, region, smtp }: Settings) {
  if (smtp !== undefined && provider !== 'smtp')
    throw Error('Choose SMTP to use mail server settings.')
  if (provider === 'smtp') {
    if (apiKey || identifier || region) throw Error('Use the SMTP connection fields.')
    return smtp === undefined ? null : JSON.stringify(smtpSettings(smtp))
  }
  // Replacement credentials are atomic. Never send a retained token to a changed endpoint.
  if (!apiKey && !identifier && !region) return null
  if (!apiKey || !/^[!-~]{16,512}$/.test(apiKey)) throw Error('Enter a valid API key or token.')
  if (provider === 'resend') return apiKey
  if (regions[provider] && !regions[provider]?.includes(region ?? ''))
    throw Error('Choose the API region for this account.')
  switch (provider) {
    case 'mailgun':
      if (!identifier || !z.hostname().safeParse(identifier).success || !identifier.includes('.'))
        throw Error('Enter your Mailgun sending domain.')
      break
    case 'twilio':
      if (!/^AC[a-fA-F0-9]{32}$/.test(identifier ?? ''))
        throw Error('Enter your Twilio account SID.')
      break
    case 'sinch':
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(identifier ?? ''))
        throw Error('Enter your Sinch service plan ID.')
      break
    case 'sms-relay':
    case 'email-relay':
      try {
        relayUrl(identifier ?? '')
      } catch {
        throw Error('Enter a public HTTPS relay URL without a query or credentials.')
      }
      break
  }
  return JSON.stringify({ apiKey, identifier, region })
}

export type Message = {
  to: string
  text: string
  subject?: string
  html?: string
  replyTo?: string
  id?: string
  fromName?: string
}
export type DeliveryResult = {
  status: 'accepted' | 'failed' | 'unknown'
  result: string
  receipt?: number
}
const basic = (user: string, pass: string) =>
  'Basic ' + Buffer.from(user + ':' + pass).toString('base64')
async function transmit(
  provider: Exclude<DeliveryProvider, 'smtp'>,
  sender: string,
  key: string,
  m: Message,
  fetcher: typeof fetch,
) {
  const { to, text, subject, html, replyTo } = m
  const from = m.fromName ? m.fromName + ' <' + sender + '>' : sender
  const id = m.id ?? randomUUID()
  const post = (
    url: string,
    authorization: string,
    body: BodyInit,
    headers: Record<string, string> = {},
  ) =>
    fetcher(url, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
      headers: { Authorization: authorization, ...headers },
      body,
    })
  const json = { 'Content-Type': 'application/json' }
  const form = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }
  if (provider === 'resend')
    return post(
      'https://api.resend.com/emails',
      'Bearer ' + key,
      JSON.stringify({ from, to: [to], subject, text, html, reply_to: replyTo }),
      { ...json, 'Idempotency-Key': id },
    )
  if (provider === 'kudosity')
    return post(
      'https://api.transmitsms.com/send-sms.json',
      kudosityAuthorization(JSON.parse(key)),
      new URLSearchParams({
        to: to.replace(/^\+/, ''),
        message: text,
        ...(sender ? { from: sender } : {}),
      }).toString(),
      form,
    )
  const { apiKey, identifier, region } = JSON.parse(key)
  providerCredentials({ provider, apiKey, identifier, region })
  switch (provider) {
    case 'sendgrid':
      return post(
        region === 'eu'
          ? 'https://api.eu.sendgrid.com/v3/mail/send'
          : 'https://api.sendgrid.com/v3/mail/send',
        'Bearer ' + apiKey,
        JSON.stringify({
          personalizations: [{ to: [{ email: to }] }],
          from: { email: sender, name: m.fromName },
          reply_to: replyTo ? { email: replyTo } : undefined,
          subject,
          content: [
            { type: 'text/plain', value: text },
            ...(html ? [{ type: 'text/html', value: html }] : []),
          ],
        }),
        json,
      )
    case 'mailgun': {
      const data = new FormData()
      for (const [name, value] of Object.entries({
        from,
        to,
        subject,
        text,
        html,
        'h:Reply-To': replyTo,
      }))
        if (value) data.set(name, value)
      return post(
        (region === 'eu' ? 'https://api.eu.mailgun.net' : 'https://api.mailgun.net') +
          '/v3/' +
          identifier +
          '/messages',
        basic('api', apiKey),
        data,
      )
    }
    case 'twilio':
      return post(
        'https://api.twilio.com/2010-04-01/Accounts/' + identifier + '/Messages.json',
        basic(identifier, apiKey),
        new URLSearchParams({ From: sender, To: to, Body: text }).toString(),
        form,
      )
    case 'sinch':
      return post(
        'https://' + region + '.sms.api.sinch.com/xms/v1/' + identifier + '/batches',
        'Bearer ' + apiKey,
        JSON.stringify({
          from: sender.replace(/^\+/, ''),
          to: [to.replace(/^\+/, '')],
          body: text,
        }),
        json,
      )
    case 'email-relay':
    case 'sms-relay':
      return postRelay(
        identifier,
        apiKey,
        {
          channel: isEmailProvider(provider) ? 'email' : 'sms',
          from: sender,
          to,
          subject,
          text,
          html,
          replyTo,
        },
        id,
      )
  }
}

export async function deliver(
  provider: DeliveryProvider,
  sender: string,
  key: string,
  message: Message,
  fetcher: typeof fetch = fetch,
): Promise<DeliveryResult> {
  const unknown = {
    status: 'unknown',
    result: 'No confirmation received. Check the provider before retrying.',
  } as const
  try {
    if (provider === 'smtp') return await sendSmtp(sender, key, message)
    const response = await transmit(provider, sender, key, message, fetcher)
    const body = response.headers.get('content-type')?.toLowerCase().includes('application/json')
      ? await response.json().catch(() => null)
      : null
    const error = body?.error
    const kudosity = provider === 'kudosity'
    if (
      !response.ok ||
      (kudosity && typeof error?.code === 'string' && error.code !== 'SUCCESS') ||
      (provider === 'twilio' && ['failed', 'undelivered', 'canceled'].includes(body?.status))
    ) {
      return {
        status: 'failed',
        result: kudosity
          ? kudositySendRejection(error?.code, error?.description, response.status)
          : !response.ok
            ? 'Provider rejected the request (HTTP ' + response.status + ').'
            : 'Provider rejected the message.',
      }
    }
    const receipt =
      kudosity && Number.isSafeInteger(body?.message_id) && body.message_id > 0
        ? body.message_id
        : undefined
    const accepted = kudosity
      ? error?.code === 'SUCCESS' && !!receipt
      : provider === 'sendgrid'
        ? response.status === 202
        : provider === 'twilio'
          ? typeof body?.sid === 'string' && body.sid.length > 0
          : typeof body?.id === 'string' && body.id.length > 0
    return accepted
      ? {
          status: 'accepted',
          result: 'Provider accepted the message. Delivery is not yet confirmed.',
          receipt,
        }
      : unknown
  } catch {
    // Provider errors can include the destination, credentials or the message itself.
    return unknown
  }
}
