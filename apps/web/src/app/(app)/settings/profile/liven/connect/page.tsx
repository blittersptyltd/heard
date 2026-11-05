'use client'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import type { HeardClient } from '@heard/core'
import { rememberLivenReturn } from '@/lib/client/liven-return'
import { ensureStarted } from '@/lib/client/heard'
import { loadSession } from '@/lib/client/session'
import { LivenTargetPicker } from '@/components/liven-target-picker'
import { SettingsShell } from '@/components/settings-shell'

const targetSchema = z.object({
  userId: z.string(),
  kind: z.enum(['human', 'managed_agent']),
  roomId: z.string().optional(),
})
export default function ConnectLivenPage() {
  const [sourceProfileId, setSourceProfileId] = useState<string | undefined>(undefined)
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [targets, setTargets] = useState<
    (z.infer<typeof targetSchema> & { name: string })[] | null
  >(null)
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    async function load() {
      try {
        const rawSource = new URLSearchParams(window.location.search).get('sourceProfileId')
        const source = rawSource === null ? undefined : z.uuid().parse(rawSource)
        setSourceProfileId(source)
        const client = await ensureStarted()
        if (!client) {
          rememberLivenReturn(source)
          window.location.href = '/login'
          return
        }
        const result = await fetch('/api/liven/profile-link/targets', {
          headers: { Authorization: `Bearer ${loadSession()?.accessToken ?? ''}` },
          cache: 'no-store',
        })
        if (!result.ok || !result.headers.get('content-type')?.includes('application/json'))
          throw new Error('Unavailable')
        const data = z.object({ targets: z.array(targetSchema) }).parse(await result.json())
        const named = await Promise.all(
          data.targets.map(async (target) => {
            try {
              const profile = await client.matrix.getProfileInfo(target.userId)
              return { ...target, name: profile.displayname || target.userId }
            } catch {
              return { ...target, name: target.userId }
            }
          }),
        )
        if (active) {
          setHeard(client)
          setTargets(named)
          if (named.length === 1) setSelected(named[0]!.userId)
        }
      } catch {
        if (active) setError('Could not load your profiles. Refresh to try again.')
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [])
  async function connect() {
    setBusy(true)
    setError(null)
    try {
      const result = await fetch('/api/liven/profile-link', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${loadSession()?.accessToken ?? ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          targetUserId: selected,
          mode: 'select',
          autoApply: true,
          sourceProfileId,
        }),
      })
      if (!result.ok || !result.headers.get('content-type')?.includes('application/json'))
        throw new Error('Unavailable')
      const { authorizationUrl } = z
        .object({ authorizationUrl: z.url() })
        .parse(await result.json())
      if (new URL(authorizationUrl).protocol !== 'https:') throw new Error('Invalid destination')
      window.location.href = authorizationUrl
    } catch {
      setError('Could not connect to Liven. Please try again.')
      setBusy(false)
    }
  }
  return (
    <SettingsShell
      heard={heard}
      active="/settings/profile"
      title="Connect a Liven profile"
      intro="Choose who will use this profile on Heard."
    >
      <LivenTargetPicker
        targets={targets}
        selected={selected}
        busy={busy}
        error={error}
        onSelect={setSelected}
        onContinue={() => void connect()}
      />
    </SettingsShell>
  )
}
