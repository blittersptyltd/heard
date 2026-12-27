'use client'

import { HostYourOwn, hostingIntro } from '@/components/host-your-own'
import { SettingsShell } from '@/components/settings-shell'
import { useHeard } from '@/lib/client/use-heard'

export default function HostingPage() {
  const { heard } = useHeard()
  return (
    <SettingsShell
      heard={heard}
      active="/settings/host-your-own"
      title="Host your own"
      intro={hostingIntro}
    >
      <HostYourOwn />
    </SettingsShell>
  )
}
