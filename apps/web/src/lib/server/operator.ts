import 'server-only'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  deliveryProviders,
  isEmailProvider,
  type DeliveryProvider,
  type Channel,
} from '../delivery-providers'
import { deliver, providerCredentials } from './delivery'
import { z } from 'zod'
import { KudosityError, kudosityCredentials, kudositySenders } from './kudosity'

export function isOperator(userId: string, allowlist: string): boolean {
  return allowlist
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .includes(userId)
}

const PROVIDER = z.enum([...deliveryProviders.email, ...deliveryProviders.sms])
const ACCOUNT_LABEL = z.string().trim().max(100).optional()
const EMAIL = z.string().trim().email().max(254)
const PHONE = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/)
export const OPERATOR_ACTION = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('kudosity.connect'),
      accountLabel: ACCOUNT_LABEL,
      apiKey: z.string().trim().min(1).max(512),
      apiSecret: z.string().trim().min(1).max(512),
    })
    .strict(),
  z
    .object({
      action: z.literal('provider.save'),
      accountLabel: ACCOUNT_LABEL,
      provider: PROVIDER,
      sender: z.string().trim().max(254),
      smtp: z.unknown().optional(),
      identifier: z.string().trim().max(1024).optional(),
      region: z.string().trim().max(8).optional(),
      apiKey: z.string().trim().max(512).optional(),
      enabled: z.boolean(),
    })
    .strict(),
  z
    .object({
      action: z.literal('delivery.test'),
      provider: PROVIDER,
      recipient: z.string().trim().min(1).max(254),
    })
    .strict(),
  z.object({ action: z.literal('invite.create'), uses: z.number().int().min(1).max(100) }).strict(),
  z
    .object({ action: z.literal('invite.revoke'), code: z.string().trim().min(1).max(128) })
    .strict(),
  z
    .object({
      action: z.literal('report.resolve'),
      id: z.number().int().positive(),
      resolution: z.string().trim().min(1).max(1000),
    })
    .strict(),
])
export interface ProviderConfig {
  provider: DeliveryProvider
  sender: string
  encrypted_key: string
  enabled: boolean
}
export interface OperatorDeps {
  provider(name: DeliveryProvider | Channel): Promise<ProviderConfig | null>
  mutate(actor: string, action: string, data: Record<string, unknown>): Promise<void>
  finishDelivery(
    id: string,
    status: 'accepted' | 'failed' | 'unknown',
    result: string,
  ): Promise<void>
  encrypt(value: string): string
  decrypt(value: string): string
  fetch: typeof fetch
}
export class OperatorError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

/** Caller must authenticate and authorize before constructing deps or invoking this function. */
export async function operatorAction(
  deps: OperatorDeps,
  actor: string,
  input: unknown,
): Promise<{ message: string; deliveryStatus?: 'accepted' | 'failed' | 'unknown' }> {
  const parsed = OPERATOR_ACTION.safeParse(input)
  if (!parsed.success) throw new OperatorError(400, 'Check the fields and try again.')
  const data = parsed.data
  if (data.action === 'kudosity.connect') {
    const credentials = kudosityCredentials(data)
    try {
      await kudositySenders(credentials, deps.fetch)
    } catch (error) {
      console.error('Kudosity connection failed', {
        stage: 'sender_id_lookup',
        kind: error instanceof KudosityError ? error.kind : 'unexpected',
        httpStatus: error instanceof KudosityError ? error.httpStatus : undefined,
        fields: error instanceof KudosityError ? error.fields : undefined,
      })
      throw new OperatorError(
        502,
        error instanceof KudosityError
          ? error.message
          : 'Could not check the Kudosity connection. Try again shortly.',
      )
    }
    try {
      await deps.mutate(actor, 'provider.save', {
        provider: 'kudosity',
        sender: '',
        enabled: false,
        ...(data.accountLabel !== undefined && { account_label: data.accountLabel }),
        encrypted_key: deps.encrypt(JSON.stringify(credentials)),
      })
    } catch {
      console.error('Kudosity connection failed', { stage: 'settings_save' })
      throw new OperatorError(
        500,
        'Kudosity accepted the connection, but heard could not save the settings. Try again shortly.',
      )
    }
    return { message: 'Kudosity connected. Choose your sender, then enable SMS.' }
  }

  if (data.action === 'provider.save') {
    let credentials: string | null = null
    if (data.provider === 'kudosity') {
      if (data.apiKey || data.smtp !== undefined)
        throw new OperatorError(400, 'Use Connect Kudosity to update both credentials.')
      const stored = await deps.provider('kudosity')
      if (!stored) throw new OperatorError(400, 'Connect Kudosity with your key and secret first.')
      try {
        const senders = await kudositySenders(
          JSON.parse(deps.decrypt(stored.encrypted_key)),
          deps.fetch,
        )
        if (data.sender && !senders.includes(data.sender)) throw new Error('invalid_sender')
      } catch {
        throw new OperatorError(
          400,
          'Could not verify this sender. Reconnect Kudosity or refresh the sender list.',
        )
      }
    } else {
      if (isEmailProvider(data.provider)) {
        if (!EMAIL.safeParse(data.sender).success)
          throw new OperatorError(400, 'Enter a valid sender email.')
      } else if (!/^[a-zA-Z0-9+ ._-]{1,32}$/.test(data.sender)) {
        throw new OperatorError(400, 'Enter an SMS sender name or international number.')
      }
      try {
        credentials = providerCredentials(data)
      } catch (error) {
        throw new OperatorError(
          400,
          error instanceof Error ? error.message : 'Check the provider details.',
        )
      }
      if (!credentials && !(await deps.provider(data.provider)))
        throw new OperatorError(
          400,
          data.provider === 'smtp'
            ? 'Enter the SMTP server settings.'
            : 'An API key is required for first setup.',
        )
    }
    await deps.mutate(actor, data.action, {
      provider: data.provider,
      sender: data.sender,
      enabled: data.enabled,
      ...(data.accountLabel !== undefined && { account_label: data.accountLabel }),
      encrypted_key: credentials ? deps.encrypt(credentials) : null,
    })
    return { message: 'Provider settings saved.' }
  }
  if (data.action !== 'delivery.test') {
    const values =
      data.action === 'invite.create'
        ? { code: `heard-${randomBytes(16).toString('hex')}`, uses: data.uses }
        : data
    await deps.mutate(actor, data.action, values)
    return {
      message:
        data.action === 'invite.create'
          ? 'Invitation created.'
          : data.action === 'invite.revoke'
            ? 'Invitation revoked.'
            : 'Report resolved.',
    }
  }
  if (!(isEmailProvider(data.provider) ? EMAIL : PHONE).safeParse(data.recipient).success)
    throw new OperatorError(400, 'Enter a valid email or international phone number, including +.')
  const config = await deps.provider(data.provider)
  if (!config?.enabled) throw new OperatorError(400, 'Save and enable this provider first.')
  const id = randomUUID()
  // Reserve before sending: database locking makes the limit safe across parallel requests.
  await deps.mutate(actor, data.action, { provider: data.provider, id })
  const email = isEmailProvider(data.provider)
  let key: string
  try {
    key = deps.decrypt(config.encrypted_key)
  } catch {
    const message = 'Could not read the saved credentials. Replace them and try again.'
    await deps.finishDelivery(id, 'failed', message)
    return { message, deliveryStatus: 'failed' }
  }
  const { status, result } = await deliver(
    data.provider,
    config.sender,
    key,
    {
      id,
      to: data.recipient,
      subject: email ? 'heard delivery check' : undefined,
      text: email
        ? 'This is the delivery check you requested from heard admin. No action is needed.'
        : 'heard delivery check. No action is needed.',
    },
    deps.fetch,
  )
  await deps.finishDelivery(id, status, result)
  return { message: result, deliveryStatus: status }
}
