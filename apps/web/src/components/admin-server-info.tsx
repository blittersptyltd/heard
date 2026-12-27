import type { OperatorOverview } from '@/lib/client/operator-api'

export function AdminServerInfo({ server }: { server: OperatorOverview['server'] }) {
  return (
    <>
      <section
        aria-labelledby="server-info-title"
        className="mt-6 rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-950"
      >
        <h2 id="server-info-title" className="text-lg font-semibold">
          This server
        </h2>
        <dl className="mt-4 grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
          {[
            ['Server domain', server.domain ?? 'Not configured'],
            ...(server.country
              ? [
                  [
                    'Server country',
                    new Intl.DisplayNames(['en'], { type: 'region' }).of(server.country),
                  ],
                ]
              : []),
            ['ActivityPub for public posts', server.publicFederation ? 'Enabled' : 'Disabled'],
            ['Matrix client URL', server.homeserverUrl],
            ['Running build', server.build ?? 'Not reported'],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="mt-1 break-all">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      {!!server.infrastructure?.length && (
        <section
          aria-labelledby="infrastructure-title"
          className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-950"
        >
          <h2 id="infrastructure-title" className="text-lg font-semibold">
            Infrastructure
          </h2>
          <dl className="mt-2 divide-y divide-gray-200 text-sm dark:divide-gray-800">
            {server.infrastructure.map(({ service, provider, location }) => (
              <div key={service} className="grid gap-1 py-3 last:pb-0 sm:grid-cols-2 sm:gap-x-8">
                <dt className="font-medium">{service}</dt>
                <dd className="break-words">
                  {provider} · {location}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </>
  )
}
