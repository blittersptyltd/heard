import { describe, expect, it, vi } from 'vitest'
import { pendingApprovals, requestApprovalAlert, type DeviceApprovalDeps } from './device-approval'

function fixture() {
  const now = 1_000_000
  const request = {
    id: '00000000-0000-4000-8000-000000000001',
    deviceId: 'new',
    displayName: 'Laptop',
    ts: now,
    expiresAt: now + 600_000,
  }
  const subscriptions = ['old', 'new', 'deleted', null].map((device_id, i) => ({
    pushkey: `key${i}`,
    user_id: '@alice:heard',
    device_id,
    endpoint: 'https://push.example',
    p256dh: 'key',
    auth: 'auth',
  }))
  const deps: DeviceApprovalDeps = {
    now: () => now,
    devices: vi.fn(async () => [
      { deviceId: 'old', displayName: 'Phone' },
      { deviceId: 'new', displayName: 'Laptop' },
    ]),
    reserve: vi.fn(async () => request),
    pending: vi.fn(async () => [request]),
    resolve: vi.fn(async () => {}),
    subscriptions: vi.fn(async () => subscriptions),
    rate: vi.fn(async () => true),
    push: {
      claim: vi.fn(async () => 'claimed' as const),
      complete: vi.fn(async () => {}),
      release: vi.fn(async () => {}),
      send: vi.fn(async () => 'ok' as const),
      touch: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
    },
  }
  return { deps, request, subscriptions }
}

describe('security approval alerts', () => {
  it('notifies only another current bound device, without social preferences or approval secrets', async () => {
    const { deps, request, subscriptions } = fixture()
    expect(await requestApprovalAlert(deps, '@alice:heard', 'new')).toMatchObject({
      delivered: 1,
      failed: 0,
    })
    expect(deps.reserve).toHaveBeenCalledWith('@alice:heard', 'new', 'Laptop')
    expect(deps.push.send).toHaveBeenCalledExactlyOnceWith(subscriptions[0], {
      kind: 'device_approval',
      eventId: `device-approval:${request.id}`,
      title: 'Approve a new sign-in',
      href: `/settings/devices?approval=${request.id}`,
      expiresAt: request.expiresAt,
    })
    expect(deps.push.complete).toHaveBeenCalledWith('key0', `device-approval:${request.id}`)
  })
  it('deduplicates retries and stops resolved or expired requests', async () => {
    const { deps, request } = fixture()
    vi.mocked(deps.push.claim).mockResolvedValue('delivered')
    await requestApprovalAlert(deps, '@alice:heard', 'new')
    expect(deps.push.send).not.toHaveBeenCalled()
    vi.mocked(deps.reserve).mockResolvedValue(null)
    expect(await requestApprovalAlert(deps, '@alice:heard', 'new')).toEqual({ status: 'resolved' })
    vi.mocked(deps.reserve).mockResolvedValue({ ...request, expiresAt: 0 })
    expect(await requestApprovalAlert(deps, '@alice:heard', 'new')).toEqual({ status: 'resolved' })
  })
  it('isolates delivery failures, releases retries and removes expired subscriptions', async () => {
    const { deps } = fixture()
    vi.mocked(deps.push.send).mockResolvedValue('error')
    expect(await requestApprovalAlert(deps, '@alice:heard', 'new')).toMatchObject({
      failed: 1,
      delivered: 0,
    })
    expect(deps.push.release).toHaveBeenCalledOnce()
    vi.mocked(deps.push.send).mockResolvedValue('gone')
    await requestApprovalAlert(deps, '@alice:heard', 'new')
    expect(deps.push.remove).toHaveBeenCalledWith('key0')
  })
  it('rate limits and rejects missing requesting devices before persistence or pushes', async () => {
    const { deps } = fixture()
    vi.mocked(deps.rate).mockResolvedValue(false)
    expect(await requestApprovalAlert(deps, '@alice:heard', 'new')).toEqual({
      status: 'rate_limited',
    })
    expect(deps.devices).not.toHaveBeenCalled()
    vi.mocked(deps.rate).mockResolvedValue(true)
    await expect(requestApprovalAlert(deps, '@alice:heard', 'forged')).rejects.toThrow(
      'no longer exists',
    )
    expect(deps.reserve).not.toHaveBeenCalled()
  })
  it('filters expired, own and deleted-device requests on recovery from offline', async () => {
    const { deps, request } = fixture()
    vi.mocked(deps.pending).mockResolvedValue([
      request,
      { ...request, deviceId: 'old' },
      { ...request, deviceId: 'gone' },
      { ...request, expiresAt: 0 },
    ])
    expect(await pendingApprovals(deps, '@alice:heard', 'old')).toEqual([request])
  })
})
