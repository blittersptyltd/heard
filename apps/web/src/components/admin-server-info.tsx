import type { OperatorOverview } from '@/lib/client/operator-api'

export function AdminServerInfo({ server }: { server: OperatorOverview['server'] }) {
  return (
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
  )
}
