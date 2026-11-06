'use client'
import { useRouter } from 'next/navigation'
import { useHeard } from '@/lib/client/use-heard'
import { InviteDialog } from '@/components/invite-dialog'
import { SettingsShell } from '@/components/settings-shell'
export default function InvitesPage() {
  const router = useRouter()
  const { heard } = useHeard()
  return (
    <SettingsShell heard={heard} title="Invite someone">
      <InviteDialog heard={heard} open onClose={() => router.push('/home')} />
    </SettingsShell>
  )
}
