import { ModerationQueue } from '@/components/admin-staff-workspace'
import { WorkspaceLayout } from '@/components/workspace-layout'
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { AuthShell, PrimaryButton } from '@/components/auth-form'
import { AdminHeader } from '@/components/admin-header'
import { OperatorConsole } from '@/components/operator-console'
import { OwnerLogin } from '@/components/local-owner'
import {
  localOwnerSettings,
  operatorSso,
  readOwnerSession,
  SESSION,
} from '@/lib/server/operator-sso'

export const dynamic = 'force-dynamic'
export default async function ServerAdminPage() {
  const local = localOwnerSettings()
  const settings = local ?? operatorSso()
  if (!settings) notFound()
  const token = (await cookies()).get(SESSION)?.value
  const owner = token
    ? await readOwnerSession(settings, token).catch(() => 'unavailable' as const)
    : null
  if (owner === 'unavailable')
    return (
      <AuthShell
        brand="heard admin"
        title="Couldn’t verify admin access"
        intro="The account directory is temporarily unavailable. Try again in a moment."
      >
        <form method="get" action="/server-admin">
          <PrimaryButton>Try again</PrimaryButton>
        </form>
      </AuthShell>
    )
  if (owner?.active && owner.role === 'moderator')
    return (
      <WorkspaceLayout
        navLabel="Heard admin"
        title="Moderation"
        sections={[{ href: '#reports', label: 'Moderation' }]}
        active="#reports"
        intro={'Moderator · ' + owner.display_name}
        header={<AdminHeader owner />}
      >
        <ModerationQueue heard={null} />
      </WorkspaceLayout>
    )
  if (owner?.active)
    return (
      <OperatorConsole
        heard={null}
        localOwner={!!local}
        primaryOwner={owner.role === 'owner'}
        ownerName={owner.display_name}
      />
    )
  if (local) return <OwnerLogin />
  if (!owner) {
    return (
      <AuthShell brand="heard admin" title="heard admin" hideTitle>
        <form method="get" action="/api/operator/sso/start">
          <PrimaryButton>Sign in with Cloudflare</PrimaryButton>
        </form>
      </AuthShell>
    )
  }
  return (
    <>
      <AdminHeader owner />
      <main className="mx-auto max-w-lg space-y-4 px-5 py-12">
        <h1 className="text-3xl font-semibold">Heard Admin</h1>
        <p>Cloudflare verified your sign-in. Server access is pending activation.</p>
        <p className="text-sm">Your operator identity</p>
        <code className="block break-all">{owner.subject}</code>
      </main>
    </>
  )
}
