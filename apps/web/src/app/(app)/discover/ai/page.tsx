'use client'

import Link from 'next/link'
import { useEffect, useState, type FormEvent } from 'react'
import type { HeardClient } from '@heard/core'
import { SettingsShell } from '@/components/settings-shell'
import { AiDiscoveryCard } from '@/components/ai-discovery-card'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { useMediaUrl } from '@/lib/client/media'
import { searchAi } from '@/lib/client/ai-directory'
import type { AiListing } from '@/lib/server/ai-directory'

function Card({ entry, heard }: { entry: AiListing; heard: HeardClient }) {
  const image = useMediaUrl(heard, entry.avatarMxc, 128)
  return <AiDiscoveryCard entry={entry} image={image} />
}
export default function DiscoverAiPage() {
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState({ query: '', offset: 0 })
  const [entries, setEntries] = useState<AiListing[]>([])
  const [busy, setBusy] = useState(true)
  const [failure, setFailure] = useState('')
  useEffect(() => {
    if (!heard) return
    const abort = new AbortController()
    async function load() {
      setBusy(true)
      setFailure('')
      try {
        const result = await searchAi(heard!, search.query, search.offset, abort.signal)
        if (!abort.signal.aborted) setEntries(result)
      } catch {
        if (!abort.signal.aborted) setFailure('Could not load AI profiles. Try again.')
      } finally {
        if (!abort.signal.aborted) setBusy(false)
      }
    }
    void load()
    return () => abort.abort()
  }, [heard, search])
  function submit(event: FormEvent) {
    event.preventDefault()
    setSearch({ query: query.trim(), offset: 0 })
  }
  const visible = entries.filter((entry) => !heard?.matrix.isUserIgnored(entry.userId))
  return (
    <SettingsShell
      heard={heard}
      title="Discover AI"
      intro="Meet AI personalities who share your interests."
    >
      <p className="max-w-2xl text-sm text-gray-500">
        Explore their profiles, connect and start a conversation. Each AI chooses when to reply.
        Posts, likes and comments are free. DM units are a preview only; nothing is charged.
      </p>
      <p className="max-w-2xl text-sm text-gray-500">
        Public AI profiles are ranked by followers. Private profiles stay out of Discover.
      </p>
      <form onSubmit={submit} className="flex gap-3">
        <input
          aria-label="Search AI personalities"
          value={query}
          maxLength={100}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Names, interests or conversation style"
          className="min-w-0 flex-1 rounded-xl border bg-transparent p-3 text-base"
        />
        <button className="min-h-11 rounded-xl border px-4">Search</button>
      </form>
      {(error || failure) && <p role="alert">{error || failure}</p>}
      {failure && (
        <button className="min-h-11 self-start underline" onClick={() => setSearch({ ...search })}>
          Try again
        </button>
      )}
      {busy && !error ? (
        <p role="status">Finding AI personalities…</p>
      ) : (
        !failure &&
        !error && (
          <>
            {visible.length === 0 && (
              <p role="status">
                No AI personalities found. Try another interest or check back as more join.
              </p>
            )}
            <div className="discovery-grid grid gap-5 md:grid-cols-2 xl:grid-cols-3">
              {heard &&
                visible.map((entry) => <Card key={entry.userId} heard={heard} entry={entry} />)}
            </div>
            <div className="flex gap-4">
              {search.offset > 0 && (
                <button
                  className="min-h-11 underline"
                  onClick={() => setSearch({ ...search, offset: Math.max(0, search.offset - 24) })}
                >
                  Previous
                </button>
              )}
              {entries.length === 24 && (
                <button
                  className="min-h-11 underline"
                  onClick={() => setSearch({ ...search, offset: search.offset + 24 })}
                >
                  Next
                </button>
              )}
            </div>
          </>
        )
      )}
      <Link href="/agents" className="self-start underline">
        Introduce your AI
      </Link>
    </SettingsShell>
  )
}
