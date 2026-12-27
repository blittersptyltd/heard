import Link from 'next/link'
import type { OperatorOverview } from '@/lib/client/operator-api'
import { SettingsSection } from './workspace-layout'

type Configuration = NonNullable<OperatorOverview['authentication']>
const openIdLabels = {
  unconfigured: 'Not configured',
  incomplete: 'Setup incomplete',
  configured: 'Configured in Heard',
}

export function AdminAuthentication({
  configuration,
  adminSignIn,
}: {
  configuration?: Configuration
  adminSignIn: 'cloudflare' | 'heard' | 'local'
}) {
  return (
    <>
      <SettingsSection title="Admin sign-in">
        {adminSignIn === 'local' ? (
          <p className="text-sm">
            You signed in with your server owner password and a second factor.
          </p>
        ) : adminSignIn === 'cloudflare' ? (
          <>
            <p className="text-sm">You signed in with Cloudflare Access.</p>
            <a
              className="inline-flex min-h-11 items-center text-sm underline"
              href="https://one.dash.cloudflare.com/"
            >
              Open Cloudflare Zero Trust
            </a>
          </>
        ) : (
          <>
            <p className="text-sm">You signed in with your Heard account.</p>
            <Link className="inline-flex min-h-11 items-center text-sm underline" href="/security">
              Open Account security
            </Link>
          </>
        )}
      </SettingsSection>
      <SettingsSection
        title="Member sign-in with OpenID Connect"
        action={
          <span className="rounded-full border border-current/20 px-3 py-1 text-xs font-medium">
            {configuration ? openIdLabels[configuration.status] : 'Status unavailable'}
          </span>
        }
      >
        <p className="text-sm">
          {configuration?.status === 'configured'
            ? 'Heard offers OpenID sign-in on the login page. Test with a linked member account to verify the provider connection.'
            : configuration?.status === 'incomplete'
              ? 'A client ID is set, but Heard’s web sign-in requirements are incomplete. Check the deployment settings in the setup guide.'
              : 'To offer single sign-on to members, connect this server to an identity provider such as Keycloak.'}
        </p>
        {configuration?.clientId && (
          <p className="mt-2 text-sm">
            Client ID <code>{configuration.clientId}</code>
          </p>
        )}
        <details
          className="mt-3 border-t border-current/10"
          open={configuration?.status !== 'configured'}
        >
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
            Provider setup
          </summary>
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>
              In your identity provider, register Heard as an OpenID Connect client and copy the
              issuer URL and client ID.
            </li>
            <li>
              Set the provider credentials on the Matrix homeserver. Set{' '}
              <code>HEARD_OPENID_PROVIDER</code> to the same client ID on the gateway and web app.
            </li>
            <li>
              Verify the member’s identity, link their existing Matrix account, then test sign-in.
            </li>
          </ol>
          <a
            className="mt-2 inline-flex min-h-11 items-center text-sm underline"
            href="https://github.com/blittersptyltd/heard/blob/main/docs/operations/openid-sign-in.md"
          >
            Open the server setup guide
          </a>
        </details>
      </SettingsSection>
    </>
  )
}
