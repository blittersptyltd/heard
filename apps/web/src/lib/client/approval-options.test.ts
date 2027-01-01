import type { HeardClient } from '@heard/core'
import { describe, expect, it, vi } from 'vitest'
import { approvalOption } from './approval-options'

function client(mode: 'none' | 'signed' | 'unsigned' | 'stale' | 'missing' | 'fails' | 'slow') {
  const getDeviceVerificationStatus = vi.fn(async () =>
    mode === 'missing' ? null : { signedByOwner: mode !== 'unsigned', crossSigningVerified: false },
  )
  const heard = {
    userId: '@user:example.test',
    deviceId: 'CURRENT',
    matrix: {
      getDevices: async () => {
        if (mode === 'fails') throw new Error('offline')
        if (mode === 'slow') return new Promise(() => {})
        const devices = [{ device_id: 'CURRENT', last_seen_ts: Date.now() }]
        if (mode !== 'none')
          devices.push({ device_id: 'OTHER', last_seen_ts: mode === 'stale' ? 1 : Date.now() })
        return { devices }
      },
      getCrypto: () => ({ getDeviceVerificationStatus }),
    },
  } as unknown as HeardClient
  return { heard, getDeviceVerificationStatus }
}

describe('device approval options', () => {
  it('never treats the current login as its own approver', async () => {
    const { heard, getDeviceVerificationStatus } = client('none')
    expect(await approvalOption(heard)).toBe('none')
    expect(getDeviceVerificationStatus).not.toHaveBeenCalled()
  })
  it.each([
    ['signed', 'available'],
    ['unsigned', 'none'],
    ['stale', 'inactive'],
    ['missing', 'unknown'],
    ['fails', 'unknown'],
  ] as const)('handles %s device information', async (mode, expected) => {
    expect(await approvalOption(client(mode).heard)).toBe(expected)
  })
  it('offers a choice when device discovery stalls', async () => {
    vi.useFakeTimers()
    try {
      const result = approvalOption(client('slow').heard)
      await vi.advanceTimersByTimeAsync(5000)
      expect(await result).toBe('unknown')
    } finally {
      vi.useRealTimers()
    }
  })
})
