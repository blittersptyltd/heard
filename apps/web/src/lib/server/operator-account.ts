import 'server-only'
import { z } from 'zod'
import { isOperator, OperatorError } from './operator'

export const DEACTIVATE_ACCOUNT = z
  .object({
    action: z.literal('account.deactivate'),
    userId: z
      .string()
      .trim()
      .max(255)
      .regex(/^@[a-z0-9._=-]+:[^\s]+$/),
    confirmation: z.string().trim().max(255),
  })
  .strict()

export interface OperatorAccount {
  userId: string
  displayName: string | null
  deactivated: boolean
  locked: boolean
  admin: boolean
}
export interface AccountDeactivationDeps {
  operators: string
  serverName: string
  lookup(userId: string): Promise<OperatorAccount>
  deactivate(userId: string): Promise<void>
  unlist(userId: string): Promise<void>
  disconnectLiven(userId: string): Promise<void>
  audit(actor: string, action: string, target: string): Promise<void>
}

export async function deactivateOperatorAccount(
  deps: AccountDeactivationDeps,
  actor: string,
  input: unknown,
): Promise<{ message: string; account: OperatorAccount }> {
  if (!isOperator(actor, deps.operators))
    throw new OperatorError(403, 'This area is for heard operators.')
  const parsed = DEACTIVATE_ACCOUNT.safeParse(input)
  if (!parsed.success || parsed.data.confirmation !== parsed.data.userId)
    throw new OperatorError(400, 'Type the full account ID to confirm.')
  const { userId } = parsed.data
  const localpart = userId.slice(1, userId.indexOf(':'))
  if (userId.slice(userId.indexOf(':') + 1) !== deps.serverName)
    throw new OperatorError(400, 'Only accounts on this heard server can be deactivated.')
  if (
    userId === actor ||
    isOperator(userId, deps.operators) ||
    ['admin', 'service', 'conduit', 'tuwunel'].includes(localpart)
  )
    throw new OperatorError(403, 'This account is protected from deactivation.')
  const before = await deps.lookup(userId)
  if (before.userId !== userId || before.admin)
    throw new OperatorError(403, 'This account is protected from deactivation.')
  await deps.audit(actor, 'account.deactivate.requested', userId)
  try {
    // On an uncertain response, re-read on the next explicit attempt; never blindly retry.
    if (!before.deactivated) await deps.deactivate(userId)
    const after = await deps.lookup(userId)
    if (after.userId !== userId || !after.deactivated || after.admin)
      throw new Error('deactivation_not_verified')
    await deps.disconnectLiven(userId)
    await deps.unlist(userId)
    await deps.audit(actor, 'account.deactivate.completed', userId)
    return {
      message:
        'Account deactivated and removed from AI discovery. Its Liven connection was removed. Historical messages and linked agent registrations are retained.',
      account: after,
    }
  } catch {
    await deps.audit(actor, 'account.deactivate.unconfirmed', userId).catch(() => undefined)
    throw new OperatorError(
      502,
      'Could not confirm all deactivation steps. Look up the account before retrying; it may already be deactivated.',
    )
  }
}
