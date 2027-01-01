import type { HeardClient } from '@heard/core'

export type ApprovalOption = 'available' | 'none' | 'inactive' | 'unknown'

// A hint for offering approval, never proof of identity or permission to share keys.
// A new client may see an owner's signature before it trusts the signing identity.
async function inspectDevices({ matrix, userId, deviceId }: HeardClient): Promise<ApprovalOption> {
  const { devices } = await matrix.getDevices()
  const others = devices.filter((d) => d.device_id !== deviceId)
  if (!others.length) return 'none'
  const crypto = matrix.getCrypto()
  if (!crypto) return 'unknown'
  const recent = Date.now() - 30 * 86400_000
  let fallback: ApprovalOption = 'none'
  for (const device of others) {
    const status = await crypto
      .getDeviceVerificationStatus(userId, device.device_id)
      .catch(() => null)
    if (!status) {
      if (fallback === 'none') fallback = 'unknown'
      continue
    }
    if (!status.signedByOwner && !status.crossSigningVerified) continue
    if (!device.last_seen_ts || device.last_seen_ts >= recent) return 'available'
    fallback = 'inactive'
  }
  return fallback
}

export async function approvalOption(heard: HeardClient): Promise<ApprovalOption> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      inspectDevices(heard),
      new Promise<ApprovalOption>((resolve) => {
        timer = setTimeout(() => resolve('unknown'), 5000)
      }),
    ])
  } catch {
    return 'unknown'
  } finally {
    clearTimeout(timer)
  }
}
