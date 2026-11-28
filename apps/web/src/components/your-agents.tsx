'use client'

import Link from 'next/link'
import { ConnectAgentDialog } from './connect-agent-dialog'
import { Avatar } from './person'
import { personaSettingsDirectory } from '@/lib/client/persona-settings'
import { useEffect, useState, type ReactNode } from 'react'
import { agentMarkOf, localpart, type HeardClient } from '@heard/core'
import { assistantPermissionsHref } from '@/lib/assistant-links'
import { agentsApi, type AgentInfo } from '@/lib/client/agents-api'
import { useSocialPersonas } from '@/lib/client/use-social-personas'
import { useRoomsVersion } from '@/lib/client/use-heard'
import { ManagementConnection } from './management-commands'
import { SettingsSection } from './workspace-layout'

export interface ConnectedAgentRow {
  id: string
  name: string
  userId: string
  managedChat?: boolean
  avatarMxc?: string | null
  detail: string
  searchTerms?: string
  status?: ReactNode
  actions: { href: string; label: string }[]
}

export function YourAgentsList({
  rows,
  heard = null,
  loading,
  error,
  connect = false,
  onDismiss,
}: {
  rows: ConnectedAgentRow[]
  heard?: HeardClient | null
  loading?: boolean
  error?: string
  connect?: boolean
  onDismiss?: () => void
}) {
  const [query, setQuery] = useState('')
  const filtered = rows.filter((row) =>
    `${row.name} ${row.userId} ${row.detail} ${row.searchTerms ?? ''}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  return (
    <SettingsSection
      title={`Connected agents (${rows.length})`}
      action={
        <ConnectAgentDialog ownerId={heard?.userId} initiallyOpen={connect} onDismiss={onDismiss} />
      }
    >
      {loading && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading your agents…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm">
          {error}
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
            className="min-h-11 w-full rounded-xl border border-gray-500/30 bg-transparent px-4 text-base"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search agents"
          />
        </label>
      )}
      {rows.length > 0 && filtered.length === 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          No agents match your search.
        </p>
      )}
      {filtered.length > 0 && (
        <div className="agent-directory">
          <table aria-label="Connected agents" className="w-full">
            <thead className="sr-only">
              <tr>
                <th scope="col">Agent</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-500/20">
              {filtered.map((row) => (
                <tr key={row.id}>
                  <th scope="row" className="py-3 text-left align-middle font-normal">
                    <div className="flex min-w-0 items-center gap-3">
                      <span aria-hidden="true">
                        <Avatar
                          key={row.userId}
                          heard={heard}
                          userId={row.userId}
                          managedChat={row.managedChat}
                          mxc={row.avatarMxc ?? null}
                          name={row.name}
                        />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2">
                          <h3 className="wrap-anywhere font-medium">{row.name}</h3>
                          {row.status}
                        </div>
                        <span className="block wrap-anywhere text-xs text-muted-foreground">
                          {row.detail}
                        </span>
                      </div>
                    </div>
                  </th>
                  <td className="align-middle">
                    <div className="agent-directory-actions flex flex-wrap justify-end gap-2">
                      {row.actions.map((action) => (
                        <Link key={action.href} href={action.href} className="settings-button">
                          {action.label}
                        </Link>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SettingsSection>
  )
}

export function YourAgents({
  heard,
  connect,
  onDismiss,
}: {
  heard: HeardClient | null
  connect?: boolean
  onDismiss?: () => void
}) {
  useRoomsVersion(heard)
  const social = useSocialPersonas(heard)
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
  const directory = personaSettingsDirectory(heard, social?.ids)
  const privateChats = directory.chats
  const privateIds = new Set(privateChats.map((chat) => chat.userId))
  const rows: ConnectedAgentRow[] = privateChats.map(({ room, userId }) => {
    const group = directory.find(userId)
    const assistant = assistants.find((a) => a.userId === userId && !a.revokedAt)
    const mark = agentMarkOf(room, userId)
    const metadata = room.currentState.getStateEvents('au.heard.management', '')?.getContent()
    const name = room.getMember(userId)?.rawDisplayName || room.name || localpart(userId)
    const actions = [{ href: `/messages/${encodeURIComponent(room.roomId)}`, label: 'Direct Chat' }]
    if (group?.social)
      actions.push({
        href: `/u/${encodeURIComponent(localpart(group.social.userId))}`,
        label: 'View profile',
      })
    if (assistant || group)
      actions.push({
        href: assistantPermissionsHref(userId),
        label: assistant ? 'Permissions' : 'Settings',
      })
    const computer =
      assistant?.runtimeLabel ||
      mark?.host ||
      (typeof metadata?.computer === 'string' ? metadata.computer : '')
    return {
      id: room.roomId,
      managedChat: true,
      userId: group?.social?.userId ?? userId,
      avatarMxc: group?.social ? null : room.getMember(userId)?.getMxcAvatarUrl(),
      name: group?.social?.name ?? name,
      detail: [group?.social ? 'Direct and Social Chat' : 'Direct Chat', computer]
        .filter(Boolean)
        .join(' · '),
      searchTerms: [
        userId,
        name,
        group?.social?.userId,
        typeof metadata?.profile === 'string' ? metadata.profile : '',
      ]
        .filter(Boolean)
        .join(' '),
      actions,
      status: <ManagementConnection heard={heard} roomId={room.roomId} />,
    }
  })
  for (const assistant of assistants.filter((a) => !a.revokedAt && !privateIds.has(a.userId))) {
    rows.push({
      id: assistant.userId,
      userId: assistant.userId,
      name: assistant.displayName,
      detail: [`@${localpart(assistant.userId)}`, assistant.runtimeLabel]
        .filter(Boolean)
        .join(' · '),
      actions: [
        {
          href: assistantPermissionsHref(assistant.userId) + '#direct-chat',
          label: 'Add Direct Chat',
        },
        { href: assistantPermissionsHref(assistant.userId), label: 'Permissions' },
      ],
    })
  }
  for (const persona of directory.socials) {
    const group = directory.find(persona.userId)
    if (group?.rooms.length) continue
    const linkedId = directory.links.find(
      (link) => link.socialUserId === persona.userId,
    )?.directUserId
    const directChat = privateChats.find((chat) => chat.userId === linkedId)
    const actions = [
      { href: `/u/${encodeURIComponent(localpart(persona.userId))}`, label: 'View profile' },
    ]
    if (directChat)
      actions.push({
        href: `/messages/${encodeURIComponent(directChat.room.roomId)}`,
        label: 'Direct Chat',
      })
    actions.push({ href: assistantPermissionsHref(persona.userId), label: 'Settings' })
    rows.push({
      id: persona.userId,
      userId: persona.userId,
      name: persona.name,
      detail: `@${localpart(persona.userId)} · Social Chat`,
      searchTerms: persona.runtime,
      actions,
    })
  }
  return (
    <YourAgentsList
      heard={heard}
      rows={rows}
      loading={loading || !social}
      error={[error, social?.error].filter(Boolean).join(' ')}
      connect={connect}
      onDismiss={onDismiss}
    />
  )
}
