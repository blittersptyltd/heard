import 'server-only'
import type { DeviceApproval } from '../device-approval'
import type { PushDeps, PushSubscriptionRow } from './push'

export interface DeviceApprovalDeps {
  devices(): Promise<{ deviceId: string; displayName: string }[]>
  reserve(userId: string, deviceId: string, name: string): Promise<DeviceApproval | null>
  pending(userId: string): Promise<DeviceApproval[]>
  resolve(userId: string, id: string): Promise<void>
  subscriptions(userId: string): Promise<PushSubscriptionRow[]>
  rate(userId: string): Promise<boolean>
  push: Pick<PushDeps, 'claim' | 'send' | 'complete' | 'release' | 'touch' | 'remove'>
  now(): number
}

/** Authenticated same-account device metadata only; this never grants access or handles keys. */
export async function requestApprovalAlert(
  deps: DeviceApprovalDeps,
  userId: string,
  deviceId: string,
) {
  if (!(await deps.rate(userId))) return { status: 'rate_limited' as const }
  const devices = await deps.devices()
  const device = devices.find((item) => item.deviceId === deviceId)
  if (!device) throw new Error('Requesting device no longer exists.')
  const request = await deps.reserve(userId, deviceId, device.displayName)
  if (!request || request.expiresAt <= deps.now()) return { status: 'resolved' as const }
  let delivered = 0
  let failed = 0
  for (const sub of await deps.subscriptions(userId)) {
    // Legacy subscriptions acquire device identity on the next normal registration refresh.
    // Never notify an unbound, departed or requesting device.
    if (
      sub.user_id !== userId ||
      !sub.device_id ||
      sub.device_id === deviceId ||
      !devices.some((item) => item.deviceId === sub.device_id)
    )
      continue
    const eventId = `device-approval:${request.id}`
    let claimed = false
    let sent = false
    try {
      const claim = await deps.push.claim(sub.pushkey, eventId)
      if (claim === 'delivered') {
        delivered++
        continue
      }
      if (claim === 'busy') {
        failed++
        continue
      }
      claimed = true
      const result = await deps.push.send(sub, {
        kind: 'device_approval',
        eventId,
        title: 'Approve a new sign-in',
        href: `/settings/devices?approval=${request.id}`,
        expiresAt: request.expiresAt,
      })
      if (result === 'gone') await deps.push.remove(sub.pushkey)
      else if (result === 'ok') {
        sent = true
        await deps.push.complete(sub.pushkey, eventId)
        await deps.push.touch(sub.pushkey)
        delivered++
      } else failed++
    } catch {
      failed++
    } finally {
      if (claimed && !sent) await deps.push.release(sub.pushkey, eventId)
    }
  }
  return { status: 'pending' as const, request, delivered, failed }
}

export async function pendingApprovals(deps: DeviceApprovalDeps, userId: string, deviceId: string) {
  const devices = await deps.devices()
  return (await deps.pending(userId)).filter(
    (request) =>
      request.deviceId !== deviceId &&
      request.expiresAt > deps.now() &&
      devices.some((device) => device.deviceId === request.deviceId),
  )
}
