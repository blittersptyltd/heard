import Link from 'next/link'
import { AuthShell } from './auth-form'
import { Spinner } from './feed-loading'

export function LivenConnectionStatus({ error }: { error?: string }) {
  return (
    <AuthShell title="Liven connection" hideTitle>
      <section className="rounded-2xl border border-gray-200 bg-background p-6 text-center dark:border-gray-700">
        <h2 className="text-xl font-semibold tracking-tight">
          {error ? 'Couldn’t connect Liven' : 'Connecting your Liven account'}
        </h2>
        {error ? (
          <>
            <p className="mt-3 text-sm" role="alert">
              {error}
            </p>
            <Link className="settings-button mt-5" href="/settings/integrations">
              Back to integrations
            </Link>
          </>
        ) : (
          <Spinner label="Finishing sign-in…" />
        )}
      </section>
    </AuthShell>
  )
}
