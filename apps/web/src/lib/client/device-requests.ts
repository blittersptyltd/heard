'use client'

import { useEffect, useState } from 'react'
import { watchDeviceRequests, type DeviceRequest, type HeardClient } from '@heard/core'

/** Requests from the person's other devices, newest first, dismissable. */
export function useDeviceRequests(heard: HeardClient | null): {
  requests: DeviceRequest[]
  dismiss: (deviceId: string) => void
} {
  const [requests, setRequests] = useState<DeviceRequest[]>([])
  useEffect(() => {
    if (!heard) return
    return watchDeviceRequests(heard.matrix, (r) =>
      setRequests((list) => [r, ...list.filter((x) => x.deviceId !== r.deviceId)]),
    )
  }, [heard])
  return {
    requests,
    dismiss: (deviceId) => setRequests((list) => list.filter((x) => x.deviceId !== deviceId)),
  }
}
