'use client'

import type { OperatorOverview } from '@/lib/client/operator-api'

export function AdminDiscovery({
  discovery,
  busy,
  act,
}: {
  discovery: NonNullable<OperatorOverview['server']['discovery']>
  busy: boolean
  act: (body: unknown) => Promise<boolean>
}) {
  return (
    <section
      aria-labelledby="discovery-title"
      className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-950"
    >
      <h2 id="discovery-title" className="text-lg font-semibold">
        Heard discovery
      </h2>
      <form
        className="mt-3 space-y-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault()
          const form = new FormData(e.currentTarget)
          const peers = String(form.get('peers') ?? '')
            .split(/[\s,]+/)
            .filter(Boolean)
          void act({
            action: 'discovery.save',
            settings: { discoverable: form.has('discoverable'), peers },
          })
        }}
      >
        <div>
          <label className="flex min-h-11 items-center gap-2 font-medium">
            <input
              type="checkbox"
              name="discoverable"
              className="h-5 w-5 shrink-0"
              defaultChecked={discovery.discoverable}
              disabled={busy}
            />
            Allow discovery by other Heard servers
          </label>
          <p className="text-muted-foreground">
            When enabled, anyone can search public profiles on this server by name or username.
            Private profiles stay hidden. Turning this off keeps full Fediverse handles working.
          </p>
        </div>
        <div>
          <label htmlFor="discovery-peers" className="font-medium">
            Server shortcuts for Find people
          </label>
          <input
            id="discovery-peers"
            name="peers"
            className="mt-2 block min-h-11 w-full rounded-lg border bg-transparent px-3 text-base"
            placeholder="community.example.org, friends.example.org"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            maxLength={1024}
            defaultValue={discovery.peers.join(', ')}
            disabled={busy}
            aria-describedby="discovery-help"
          />
          <p id="discovery-help" className="mt-2 text-muted-foreground">
            Enter up to four trusted domains, separated by commas. For example, adding town.example
            lets members type alex.town. A name or username alone stays on this server.
          </p>
        </div>
        <button className="min-h-11 rounded-full border px-4 disabled:opacity-50" disabled={busy}>
          Save discovery settings
        </button>
      </form>
    </section>
  )
}
