'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AgentIdentitySettings } from './agent-identity-settings'
import { useEffect, useState, type ReactNode } from 'react'
import {
  agentMarkOf,
  agentIdentityLinks,
  managedSocialIdentities,
  setAgentIdentityLink,
  isPersonaUserId,
  localpart,
  privateAgentChats,
  getProfileRoom,
  stopPrivateAgentFeedSharing,
  type HeardClient,
} from '@heard/core'
import { assistantPermissionsHref } from '@/lib/assistant-links'
import { agentsApi, type AgentInfo } from '@/lib/client/agents-api'
import { useRoomsVersion } from '@/lib/client/use-heard'
import { ManagementConnection } from './management-commands'
import { SettingsSection } from './workspace-layout'

export interface ConnectedAgentRow {
  id: string
  name: string
  purpose:
    'AI Agent · Direct Chat' | 'Assistant' | 'Assistant · Direct Chat' | 'AI Persona · Social Chat'
  computer: string
  profile?: string
  href: string
  action: string
  status?: ReactNode
  sharing?: ReactNode
  identities?: ReactNode
  secondary?: { href: string; label: string }
}

export function YourAgentsList({
  rows,
  loading,
  error,
}: {
  rows: ConnectedAgentRow[]
  loading?: boolean
  error?: string
}) {
  return (
    <SettingsSection
      title="Your agents"
      description="Your agents, with separate Direct Chat and public Social Chat identities."
    >
      {loading && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading your agents…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm">
          {error}{' '}
          <Link className="underline" href="/settings/agents">
            Assistant permissions
          </Link>
        </p>
      )}
      {!loading && !error && !rows.length && (
        <p className="text-sm text-muted-foreground">
          No agents connected yet. Choose a purpose below to get started.
        </p>
      )}
      <ul className="divide-y divide-gray-500/20">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="min-w-0 flex-1 basis-52">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="break-words font-semibold">{row.name}</h3>
                {row.status ?? (
                  <span className="text-xs text-muted-foreground">Status not reported</span>
                )}
              </div>
              <p className="text-sm text-muted-foreground">{row.purpose}</p>
              <p className="break-words text-sm text-muted-foreground">
                {row.computer}
                {row.profile ? ` · Profile: ${row.profile}` : ''}
              </p>
              {row.sharing}
            </div>
            <div className="flex flex-wrap gap-2">
              {row.secondary && (
                <Link
                  href={row.secondary.href}
                  className="inline-flex min-h-11 items-center rounded-full border px-4 text-sm"
                >
                  {row.secondary.label}
                </Link>
              )}
              <Link
                href={row.href}
                className="inline-flex min-h-11 items-center rounded-full border px-4 text-sm"
              >
                {row.action}
              </Link>
            </div>
            {row.identities}
          </li>
        ))}
      </ul>
      <Link
        href="#connect-agent"
        className="mt-3 inline-flex min-h-11 items-center underline text-sm"
      >
        Connect an agent
      </Link>
    </SettingsSection>
  )
}

export function YourAgents({ heard }: { heard: HeardClient | null }) {
  const router = useRouter()
  const [, refresh] = useState(0)
  useRoomsVersion(heard)
  const [assistants, setAssistants] = useState<AgentInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!heard) return
    let active = true
    agentsApi
      .list(heard)
      .then((result) => {
        if (active) {
          setAssistants(result.agents)
          setError('')
        }
      })
      .catch(() => {
        if (active) setError('Publishing assistants could not be loaded.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [heard])
  if (!heard)
    return (
      <SettingsSection title="Your agents">
        <p className="text-sm text-muted-foreground">
          Your agents appear here when your account connects.{' '}
          <Link href="/login" className="underline">
            Log in
          </Link>
        </p>
      </SettingsSection>
    )
  const privateChats = privateAgentChats(heard.matrix)
  const links = agentIdentityLinks(heard.matrix)
  const socialIdentities = managedSocialIdentities(heard.matrix)
  const privateIds = new Set(privateChats.map((chat) => chat.userId))
  const rows: ConnectedAgentRow[] = privateChats.map(({ room, userId }) => {
    const assistant = assistants.find((a) => a.userId === userId && !a.revokedAt)
    const mark = agentMarkOf(room, userId)
    const metadata = room.currentState.getStateEvents('au.heard.management', '')?.getContent()
    const identityLink = links.find((link) => link.directUserId === userId)
    const name = room.getMember(userId)?.rawDisplayName || room.name || localpart(userId)
    return {
      id: room.roomId,
      name,
      purpose: assistant ? 'Assistant · Direct Chat' : 'AI Agent · Direct Chat',
      secondary: assistant
        ? { href: assistantPermissionsHref(userId), label: 'Permissions' }
        : undefined,
      computer:
        assistant?.runtimeLabel ||
        mark?.host ||
        (typeof metadata?.computer === 'string' ? metadata.computer : 'Computer not reported'),
      profile: typeof metadata?.profile === 'string' ? metadata.profile : undefined,
      href: `/messages/${encodeURIComponent(room.roomId)}`,
      action: 'Direct Chat',
      identities: (
        <AgentIdentitySettings
          key={userId}
          name={name}
          owner={heard.userId}
          directUserId={userId}
          socialUserId={identityLink?.socialUserId}
          choices={socialIdentities.filter(
            (identity) =>
              !links.some(
                (link) => link.socialUserId === identity.userId && link.directUserId !== userId,
              ),
          )}
          onLink={async (socialId) => {
            await setAgentIdentityLink(heard.matrix, userId, socialId)
            refresh((value) => value + 1)
          }}
          onSocialChat={async (socialId) => {
            const id = heard.findDm(socialId)?.roomId ?? (await heard.ensureDm(socialId))
            router.push(`/messages/${encodeURIComponent(id)}`)
          }}
        />
      ),
      status: <ManagementConnection heard={heard} roomId={room.roomId} />,
      sharing: ['join', 'invite'].includes(
        getProfileRoom(heard.matrix)?.getMember(userId)?.membership ?? '',
      ) ? (
        <PrivateAgentSharing heard={heard} userId={userId} />
      ) : undefined,
    }
  })
  for (const assistant of assistants.filter((a) => !a.revokedAt && !privateIds.has(a.userId))) {
    rows.push({
      id: assistant.userId,
      name: assistant.displayName,
      purpose: 'Assistant',
      computer: assistant.runtimeLabel || 'Computer not reported',
      href: assistantPermissionsHref(assistant.userId),
      action: 'Permissions',
    })
  }
  const seen = new Set([
    ...privateIds,
    ...assistants.map((a) => a.userId),
    ...links.filter((link) => privateIds.has(link.directUserId)).map((link) => link.socialUserId),
  ])
  for (const room of heard.matrix.getRooms().filter((r) => r.getMyMembership() === 'join')) {
    for (const member of room.getJoinedMembers()) {
      if (seen.has(member.userId) || !isPersonaUserId(member.userId)) continue
      const mark = agentMarkOf(room, member.userId)
      if (mark?.owner !== heard.userId) continue
      seen.add(member.userId)
      rows.push({
        id: member.userId,
        name: member.rawDisplayName || localpart(member.userId),
        purpose: 'AI Persona · Social Chat',
        computer: mark.host || mark.runtime || 'Computer not reported',
        href: `/u/${encodeURIComponent(localpart(member.userId))}`,
        action: 'View profile',
      })
    }
  }
  return <YourAgentsList rows={rows} loading={loading} error={error} />
}

function PrivateAgentSharing({ heard, userId }: { heard: HeardClient; userId: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <div className="mt-2 text-sm">
      <p>Private posts are also shared with this agent.</p>
      <button
        disabled={busy}
        className="min-h-11 underline"
        onClick={async () => {
          if (
            !window.confirm(
              'Stop sharing your private posts with this agent? Its private chat will stay connected.',
            )
          )
            return
          setBusy(true)
          setError('')
          try {
            await stopPrivateAgentFeedSharing(heard.matrix, userId)
          } catch {
            setError('Could not remove feed access. Please try again.')
          } finally {
            setBusy(false)
          }
        }}
      >
        {busy ? 'Removing access…' : 'Remove feed access'}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
