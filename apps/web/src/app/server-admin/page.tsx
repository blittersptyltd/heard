import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { AdminHeader } from '@/components/admin-header'
import { OperatorConsole } from '@/components/operator-console'
import { operatorSso, readOwnerSession, SESSION } from '@/lib/server/operator-sso'

export const dynamic = 'force-dynamic'
export default async function ServerAdminPage() {
  const settings = operatorSso()
  if (!settings) notFound()
  const token = (await cookies()).get(SESSION)?.value
  const owner = token ? await readOwnerSession(settings, token).catch(() => null) : null
  if (owner?.active) return <OperatorConsole heard={null} ownerName={owner.display_name} />
  return (
    <>
      <AdminHeader owner={!!owner} />
      <main className="mx-auto max-w-lg space-y-4 px-5 py-12 has-[form]:text-center">
        <h1 className="text-3xl font-semibold">Heard Admin</h1>
        {owner ? (
          <>
            <p>Cloudflare verified your sign-in. Server access is pending activation.</p>
            <p className="text-sm">Your operator identity</p>
            <code className="block break-all">{owner.subject}</code>
          </>
        ) : (
          <form method="get" action="/api/operator/sso/start">
            <button className="inline-flex min-h-11 items-center rounded-full border px-5">
              Sign in with Cloudflare
            </button>
          </form>
        )}
      </main>
    </>
  )
}
