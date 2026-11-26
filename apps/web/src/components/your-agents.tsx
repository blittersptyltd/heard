'use client'

import Link from 'next/link'
import { AddDirectChat } from './add-direct-chat'
import { LivenProfileChoice } from './liven-profile-choice'
import { AgentIdentitySettings } from './agent-identity-settings'
import { useEffect, useState, type ReactNode } from 'react'
import {
  agentMarkOf,
  agentIdentityLinks,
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
  const [query, setQuery] = useState('')
  const filtered = rows.filter((row) =>
    `${row.name} ${row.purpose} ${row.computer} ${row.profile ?? ''}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  return (
    <SettingsSection
      title={`Connected agents (${rows.length})`}
      description="Direct Chats are for instructions and work. Social Chats are separate conversations with public personas."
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
          No agents connected yet. Use Connect an agent to get started.
        </p>
      )}
      {rows.length > 0 && (
        <label className="block">
          <span className="sr-only">Search agents</span>
          <input
            className="settings-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name, role or computer"
          />
        </label>
      )}
      {rows.length > 0 && filtered.length === 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          No agents match your search.
        </p>
      )}
      <ul className="settings-list settings-agent-list">
        {filtered.map((row) => (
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
                <Link href={row.secondary.href} className="settings-button">
                  {row.secondary.label}
                </Link>
              )}
              <Link href={row.href} className="settings-button">
                {row.action}
              </Link>
            </div>
            {row.identities}
          </li>
        ))}
      </ul>
      <Link href="/agents/connect" className="settings-button self-start">
        Connect an agent
      </Link>
    </SettingsSection>
  )
}

export function YourAgents({ heard }: { heard: HeardClient | null }) {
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
  const privateIds = new Set(privateChats.map((chat) => chat.userId))
  const rows: ConnectedAgentRow[] = privateChats.map(({ room, userId }) => {
    const assistant = assistants.find((a) => a.userId === userId && !a.revokedAt)
    const mark = agentMarkOf(room, userId)
    const metadata = room.currentState.getStateEvents('au.heard.management', '')?.getContent()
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
      secondary: {
        href: assistantPermissionsHref(assistant.userId) + '#direct-chat',
        label: 'Add Direct Chat',
      },
    })
  }
  const seen = new Set([...privateIds, ...assistants.map((a) => a.userId)])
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
        identities: (
          <div className="w-full min-w-0 space-y-3">
            {(() => {
              const directId = agentIdentityLinks(heard.matrix).find(
                (link) => link.socialUserId === member.userId,
              )?.directUserId
              const directChat = privateChats.find((chat) => chat.userId === directId)
              return directChat ? (
                <Link
                  className="settings-button"
                  href={`/messages/${encodeURIComponent(directChat.room.roomId)}`}
                >
                  Direct Chat
                </Link>
              ) : (
                <AddDirectChat
                  owner={heard.userId}
                  userId={member.userId}
                  name={member.rawDisplayName || localpart(member.userId)}
                />
              )
            })()}
            <LivenProfileChoice
              heard={heard}
              targetUserId={member.userId}
              targetName={member.rawDisplayName || localpart(member.userId)}
              managedByYou
            />
          </div>
        ),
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
