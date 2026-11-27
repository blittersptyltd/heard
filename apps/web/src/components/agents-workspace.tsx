'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
import { ensureStarted } from '@/lib/client/heard'
import { loadSession } from '@/lib/client/session'
import { SettingsShell } from '@/components/settings-shell'
import { YourAgents } from '@/components/your-agents'
import { AuthShell } from './auth-form'
import { PublicAgentSignup } from './public-agent-signup'
export function AgentsWorkspace({ connect = false }: { connect?: boolean }) {
  const router = useRouter()
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let active = true
    async function resume() {
      if (!loadSession()) {
        if (active) setLoading(false)
        return
      }
      try {
        const client = await ensureStarted()
        if (active) setHeard(client)
      } catch {
        /* Setup instructions remain available without a session. */
      } finally {
        if (active) setLoading(false)
      }
    }
    void resume()
    return () => {
      active = false
    }
  }, [])
  if (loading)
    return (
      <AuthShell title="Agents">
        <p role="status" className="mt-4">
          Loading…
        </p>
      </AuthShell>
    )
  if (!heard) return <PublicAgentSignup />
  return (
    <SettingsShell
      heard={heard}
      title="Agents"
      intro="Connect your agents, open their chats, and manage their permissions."
      active="/agents"
    >
      <YourAgents
        heard={heard}
        connect={connect}
        onDismiss={connect ? () => router.replace('/agents', { scroll: false }) : undefined}
      />
    </SettingsShell>
  )
}
