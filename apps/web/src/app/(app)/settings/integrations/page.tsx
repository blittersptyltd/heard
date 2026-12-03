'use client'
import { useSyncExternalStore } from 'react'
import { loadSession, subscribeSession } from '@/lib/client/session'
import { SettingsShell } from '@/components/settings-shell'
import { LivenIntegration } from '@/components/liven-account-settings'
import { useHeard } from '@/lib/client/use-heard'

export default function IntegrationsPage() {
  const { heard, error } = useHeard()
  const session = useSyncExternalStore(subscribeSession, loadSession, () => null)
  return (
    <SettingsShell heard={heard} active="/settings/integrations" title="Integrations">
      {session ? (
        <LivenIntegration key={session.userId} />
      ) : error ? (
        <p role="alert">{error}</p>
      ) : (
        <p role="status">Loading integrations…</p>
      )}
    </SettingsShell>
  )
}
