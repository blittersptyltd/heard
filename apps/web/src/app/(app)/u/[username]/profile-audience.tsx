'use client'

import { useSyncExternalStore, type ReactNode } from 'react'
import { loadSession, subscribeSession } from '@/lib/client/session'

export function ProfileAudience({ member, children }: { member: ReactNode; children: ReactNode }) {
  const session = useSyncExternalStore(subscribeSession, loadSession, () => null)
  return session?.accessToken ? member : children
}
