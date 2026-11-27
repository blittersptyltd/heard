'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { isPersonaUserId, localpart, setAgentIdentityLink, type HeardClient } from '@heard/core'
import { personaSettingsDirectory, type PersonaSettingsGroup } from '@/lib/client/persona-settings'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { useSocialPersonas } from '@/lib/client/use-social-personas'
import { AssistantSettings } from './assistant-settings'
import { PrivateAgentSharing } from './private-agent-sharing'
import { AgentIdentitySettings } from './agent-identity-settings'
import { AddDirectChat } from './add-direct-chat'
import { LivenProfileChoice } from './liven-profile-choice'
import { ManagementConnection } from './management-commands'
import { SettingsShell } from './settings-shell'
import { SettingsSection } from './workspace-layout'

export function PersonaSettingsOverview({
  group,
  connection,
  grouping,
  owner,
}: {
  group: PersonaSettingsGroup
  connection: (roomId: string) => ReactNode
  grouping?: ReactNode
  owner: string
}) {
  const { rooms, social } = group
  const [selected, setSelected] = useState('')
  const targets = [
    ...(rooms.length ? [{ ...rooms[0], label: 'Direct Chat' }] : []),
    ...(social ? [{ ...social, label: 'Social Chat' }] : []),
  ]
  const target = targets.find((item) => item.userId === selected) ?? targets[0]
  return (
    <>
      <SettingsSection title="Communication">
        <h3 className="font-semibold">Private Direct Chat</h3>
        {rooms.length ? (
          rooms.map((room) => (
            <div key={room.roomId} className="space-y-2">
              <p className="text-sm">Only you and the agent · Private posts: {room.feed}</p>
              <p className="break-all text-sm text-muted-foreground">{room.userId}</p>
              <Link
                className="settings-button"
                href={`/messages/${encodeURIComponent(room.roomId)}`}
              >
                Open Direct Chat{rooms.length > 1 ? ` · ${room.roomId}` : ''}
              </Link>
            </div>
          ))
        ) : (
          <p className="text-sm">No verified Direct Chat linked.</p>
        )}
        <h3 className="font-semibold">Social Chat</h3>
        {social ? (
          <div className="space-y-2">
            <p className="text-sm">Public persona · {social.name}</p>
            <p className="break-all text-sm text-muted-foreground">{social.userId}</p>
            <Link
              className="settings-button"
              href={`/u/${encodeURIComponent(localpart(social.userId))}`}
            >
              View social profile
            </Link>
          </div>
        ) : (
          <p className="text-sm">No social persona linked.</p>
        )}
        <p className="text-sm text-muted-foreground">
          Posting as you and editing your profile require separate assistant permissions.
        </p>
        {grouping}
      </SettingsSection>
      <SettingsSection title="Connection status">
        {rooms.map((room) => (
          <div key={room.roomId} className="space-y-1">
            <p className="flex flex-wrap items-center gap-2">
              Direct Chat {connection(room.roomId)}
            </p>
            <p className="break-words text-sm text-muted-foreground">
              {[room.computer, room.profile].filter(Boolean).join(' · ') ||
                'Host and profile unavailable'}
            </p>
          </div>
        ))}
        {social && (
          <p className="text-sm">
            Social Chat · Listener status unavailable{social.runtime && ` · ${social.runtime}`}
          </p>
        )}
      </SettingsSection>
      <SettingsSection
        title="Liven access"
        description="You can use both chats without linking a character."
      >
        {targets.length > 1 && (
          <label className="block text-sm">
            Chat identity
            <select
              className="mt-1 block min-h-11 w-full rounded-lg border bg-background px-3 text-base"
              value={target.userId}
              onChange={(event) => setSelected(event.target.value)}
            >
              {targets.map((item) => (
                <option key={item.userId} value={item.userId}>
                  {item.label} · {item.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <LivenProfileChoice
          key={target.userId}
          heard={{ userId: owner }}
          targetUserId={target.userId}
          targetName={target.name}
          managedByYou
        />
      </SettingsSection>
    </>
  )
}

function PersonaGrouping({
  heard,
  group,
  candidates,
  linked,
  connectorSocialIds,
}: {
  heard: HeardClient
  group: PersonaSettingsGroup
  candidates: { userId: string; name: string }[]
  linked: boolean
  connectorSocialIds: readonly string[]
}) {
  const [choice, setChoice] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const hasDirect = group.rooms.length > 0
  if (!linked && !candidates.length) return null
  async function save() {
    setBusy(true)
    setError('')
    try {
      const directId = hasDirect ? group.id : choice
      const socialId = hasDirect ? choice : group.id
      await setAgentIdentityLink(
        heard.matrix,
        directId,
        linked ? null : socialId,
        connectorSocialIds,
      )
      setChoice('')
      setMessage(linked ? 'Settings separated.' : 'Settings grouped.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the grouping.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="min-w-0 text-sm">
      <summary className="min-h-11 cursor-pointer py-3 underline">Manage settings grouping</summary>
      <p className="mb-3">
        Group the two accounts you use for the same agent. Each keeps its own permissions and chat
        history.
      </p>
      {!linked && (
        <label className="block">
          {hasDirect ? 'Existing social persona' : 'Existing Direct Chat'}
          <select
            value={choice}
            onChange={(event) => setChoice(event.target.value)}
            className="my-2 block min-h-11 w-full rounded-lg border bg-background px-3 text-base"
          >
            <option value="">{hasDirect ? 'Choose a persona' : 'Choose a private account'}</option>
            {candidates.map((item) => (
              <option key={item.userId} value={item.userId}>
                {item.name} · {item.userId}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        type="button"
        className="settings-button"
        disabled={busy || (!linked && !candidates.some((item) => item.userId === choice))}
        onClick={save}
      >
        {busy ? 'Saving…' : linked ? 'Separate settings' : 'Group in settings'}
      </button>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </details>
  )
}

function PersonaAgentSettings({ agentId }: { agentId: string }) {
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  const social = useSocialPersonas(heard)
  const directory = heard && personaSettingsDirectory(heard, social?.ids)
  const group = directory?.find(agentId)
  return (
    <SettingsShell
      heard={heard}
      active="/agents"
      title={group ? `${group.name} settings` : 'Agent settings'}
      closeHref="/agents"
    >
      {social?.error && <p role="alert">{social.error}</p>}
      {heard && directory && group ? (
        <PersonaSettingsOverview
          key={group.id}
          group={group}
          connection={(roomId) => <ManagementConnection heard={heard} roomId={roomId} />}
          grouping={
            <>
              {group.rooms.some((room) => room.feed === 'Shared' || room.feed === 'Invited') && (
                <PrivateAgentSharing heard={heard} userId={group.id} />
              )}
              <PersonaGrouping
                heard={heard}
                group={group}
                connectorSocialIds={social?.ids ?? []}
                candidates={directory.groupingCandidates(group)}
                linked={directory.links.some((link) => link.directUserId === group.id)}
              />
              {group.social && !group.rooms.length && (
                <AddDirectChat
                  owner={heard.userId}
                  userId={group.social.userId}
                  name={group.social.name}
                />
              )}
              {group.rooms.length > 0 && !group.social && (
                <AgentIdentitySettings
                  owner={heard.userId}
                  directUserId={group.id}
                  name={group.name}
                />
              )}
            </>
          }
          owner={heard.userId}
        />
      ) : (
        <p role={error ? 'alert' : 'status'}>
          {error ??
            (heard && social
              ? 'This account has no visible connection to that agent.'
              : 'Loading agent settings…')}
        </p>
      )}
    </SettingsShell>
  )
}

export function AgentSettings({
  agentId,
  fromAssistants,
}: {
  agentId: string
  fromAssistants?: boolean
}) {
  return isPersonaUserId(agentId) ? (
    <PersonaAgentSettings agentId={agentId} />
  ) : (
    <AssistantSettings agentId={agentId} fromAssistants={fromAssistants} />
  )
}
