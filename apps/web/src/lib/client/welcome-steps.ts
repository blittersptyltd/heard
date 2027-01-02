import type { HeardClient } from '@heard/core'

import { Method } from '../../../../../packages/core/node_modules/matrix-js-sdk/lib/http-api/method.js'

export type WelcomeStep = 'profile' | 'install' | 'notifications' | 'invite'
type Progress = WelcomeStep | 'done'
const EVENT = 'au.heard.welcome.v1'

declare module '../../../../../packages/core/node_modules/matrix-js-sdk' {
  interface AccountDataEvents {
    'au.heard.welcome.v1': { step: Progress }
  }
}

export function standalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

export function appleMobile() {
  return (
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  )
}

export function resumeStep(value: unknown, installed: boolean): WelcomeStep {
  if (value === 'install') return installed ? 'notifications' : 'install'
  if (value === 'notifications' || value === 'invite') return value
  return 'profile'
}

// Safari and the Home Screen app can have separate browser storage. Sync only the
// step name through the member's account. Never store contact or permission data.
const pending = new WeakMap<HeardClient, { step: Progress; write: Promise<unknown> }>()
export function welcomeProgress(heard: HeardClient) {
  return pending.get(heard)?.step ?? heard.matrix.getAccountData(EVENT)?.getContent().step
}

// The SDK may report Prepared from IndexedDB before network sync. During this
// window even getAccountDataFromServer returns the old cache. Read just this
// marker on app launch so opening a newly installed app resumes the right step.
export async function launchProgress(heard: HeardClient) {
  if (pending.has(heard) || heard.matrix.getSyncState() === 'SYNCING') return welcomeProgress(heard)
  try {
    const data = await heard.matrix.http.authedRequest<{ step?: Progress }>(
      Method.Get,
      `/user/${encodeURIComponent(heard.userId)}/account_data/${EVENT}`,
      undefined,
      undefined,
      { localTimeoutMs: 2000 },
    )
    return data.step
  } catch {
    return welcomeProgress(heard)
  }
}

export function rememberStep(heard: HeardClient, step: Progress) {
  // Serialize fast Back/Next clicks and let Safari save progress before handoff.
  const previous = pending.get(heard)
  const write = (previous?.write ?? Promise.resolve())
    .then(() => heard.matrix.setAccountData(EVENT, { step }))
    .then(() => {
      if (pending.get(heard)?.write === write) pending.delete(heard)
    })
    .catch(() => {
      // Keep the choice for this session even when account sync is offline.
    })
  pending.set(heard, { step, write })
  // A lost sync echo must not block a member from using Heard.
  return Promise.race([write, new Promise<void>((resolve) => setTimeout(resolve, 2000))])
}
