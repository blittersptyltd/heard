'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { isPersonaUserId, localpart, setAgentIdentityLink, type HeardClient } from '@heard/core'
import { personaSettingsDirectory, type PersonaSettingsGroup } from '@/lib/client/persona-settings'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { useSocialPersonas } from '@/lib/client/use-social-personas'
import { AssistantSettings } from './assistant-settings'
import { PrivateAgentSharing } from './private-agent-sharing'
import { AgentIdentitySettings } from './agent-identity-settings'
import { AddDirectChat } from './add-direct-chat'
import { LivenProfileChoice, readLivenProfileLink } from './liven-profile-choice'
import { ManagementConnection } from './management-commands'
import { SettingsShell } from './settings-shell'
import { SettingsSection } from './workspace-layout'

export function PersonaSettingsOverview({
  group,
  connection,
  grouping,
  sharing,
  owner,
}: {
  group: PersonaSettingsGroup
  connection: (roomId: string) => ReactNode
  grouping?: ReactNode
  sharing?: ReactNode
  owner: string
}) {
  const { rooms, social } = group
  return (
    <>
      <SettingsSection title="Chats">
        <div className="divide-y divide-gray-500/20">
          <div className="space-y-3 pb-4">
            {rooms.map((room, index) => (
              <div key={room.roomId} className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <h3 className="font-semibold">
                      Direct Chat{rooms.length > 1 && ` ${index + 1}`}
                    </h3>
                    {connection(room.roomId)}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Private conversations with your agent.
                  </p>
                  {room.computer && <p className="break-words text-sm">{room.computer}</p>}
                </div>
                <Link
                  className="settings-button"
                  href={`/messages/${encodeURIComponent(room.roomId)}`}
                >
                  Open Direct Chat
                </Link>
              </div>
            ))}
            {!rooms.length && (
              <>
                <h3 className="font-semibold">Direct Chat</h3>
                <p className="text-sm text-muted-foreground">
                  No private chat linked to this agent.
                </p>
                {grouping}
                {social && (
                  <AddDirectChat owner={owner} userId={social.userId} name={social.name} />
                )}
              </>
            )}
            {sharing}
          </div>
          <div className="space-y-3 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <h3 className="font-semibold">Social Chat</h3>
                <p className="break-words text-sm text-muted-foreground">
                  {social
                    ? `Public persona · @${localpart(social.userId)}`
                    : 'No public persona linked to this agent.'}
                </p>
              </div>
              {social && (
                <Link
                  className="settings-button"
                  href={`/u/${encodeURIComponent(localpart(social.userId))}`}
                >
                  View social profile
                </Link>
              )}
            </div>
            {!social && (
              <>
                {grouping}
                <AgentIdentitySettings owner={owner} directUserId={group.id} name={group.name} />
              </>
            )}
          </div>
          <details className="text-sm">
            <summary className="min-h-11 cursor-pointer pt-3 underline">Connection details</summary>
            <dl className="space-y-3 text-muted-foreground">
              {rooms.map((room) => (
                <div key={room.roomId}>
                  <dt className="font-medium text-foreground">Direct Chat</dt>
                  <dd className="break-all">{room.userId}</dd>
                  {room.profile && <dd className="break-words">Local profile · {room.profile}</dd>}
                  <dd>Private post access · {room.feed}</dd>
                </div>
              ))}
              {social && (
                <div>
                  <dt className="font-medium text-foreground">Social Chat</dt>
                  <dd className="break-all">{social.userId}</dd>
                  {social.runtime && <dd className="break-words">{social.runtime}</dd>}
                  <dd>Live status unavailable</dd>
                </div>
              )}
            </dl>
            {social && rooms.length > 0 && grouping}
          </details>
        </div>
      </SettingsSection>
      <SettingsSection
        title="Liven profile"
        description={
          social && rooms.length
            ? 'Manage the character linked to this agent. Its public persona can supply the photo and bio for Direct Chat.'
            : 'Optionally connect a Liven character to this agent.'
        }
      >
        {social && rooms.length ? (
          <PairedLivenProfile
            key={JSON.stringify([owner, group.id, social.userId])}
            owner={owner}
            direct={rooms[0]}
            social={social}
          />
        ) : (
          <LivenProfileChoice
            heard={{ userId: owner }}
            targetUserId={group.id}
            targetName={group.name}
            managedByYou
            embedded
          />
        )}
      </SettingsSection>
    </>
  )
}

/** Reuse the account that already holds consent. New paired links belong to the public persona. */
function PairedLivenProfile({
  owner,
  direct,
  social,
}: {
  owner: string
  direct: { userId: string; name: string }
  social: { userId: string; name: string }
}) {
  const [source, setSource] = useState<'loading' | 'error' | 'direct' | 'social' | 'both'>(
    'loading',
  )
  const [selected, setSelected] = useState<'social' | 'direct'>('social')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      readLivenProfileLink(owner, direct.userId, controller.signal),
      readLivenProfileLink(owner, social.userId, controller.signal),
    ])
      .then(([privateLink, publicLink]) => {
        if (!controller.signal.aborted)
          setSource(privateLink.active ? (publicLink.active ? 'both' : 'direct') : 'social')
      })
      .catch(() => {
        if (!controller.signal.aborted) setSource('error')
      })
    return () => controller.abort()
  }, [owner, direct.userId, social.userId, attempt])
  const refresh = () => {
    setSource('loading')
    setAttempt((value) => value + 1)
  }
  if (source === 'loading')
    return (
      <p role="status" className="text-sm">
        Checking existing profile…
      </p>
    )
  if (source === 'error')
    return (
      <div className="text-sm">
        <p role="alert">Could not check this agent’s existing profiles.</p>
        <button type="button" className="settings-button" onClick={refresh}>
          Try again
        </button>
      </div>
    )
  const target = (source === 'both' ? selected : source) === 'direct' ? direct : social
  return (
    <>
      {source === 'both' && (
        <label className="text-sm">
          Two existing profiles are linked. Choose one to manage.
          <select
            className="mt-2 block min-h-11 rounded-lg border bg-background px-3 text-base"
            value={selected}
            onChange={(event) => setSelected(event.target.value === 'direct' ? 'direct' : 'social')}
          >
            <option value="social">Social Chat profile</option>
            <option value="direct">Direct Chat profile</option>
          </select>
        </label>
      )}
      <LivenProfileChoice
        key={target.userId}
        heard={{ userId: owner }}
        targetUserId={target.userId}
        targetName={target.name}
        managedByYou
        embedded
        onUnlinked={refresh}
      />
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
    setMessage('')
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
      setMessage(linked ? 'Accounts unlinked.' : 'Accounts linked.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the grouping.')
    } finally {
      setBusy(false)
    }
  }
  const Container = linked ? 'div' : 'details'
  return (
    <Container className="min-w-0 text-sm">
      {!linked && (
        <summary className="min-h-11 cursor-pointer py-3 underline">
          {hasDirect ? 'Link an existing persona' : 'Link an existing Direct Chat'}
        </summary>
      )}
      <p className="my-3">
        {linked
          ? 'Each account will have its own settings page.'
          : 'Choose the account you already use for this agent.'}{' '}
        Each chat keeps its own history and permissions.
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
        {busy ? 'Saving…' : linked ? 'Unlink accounts' : 'Link accounts'}
      </button>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </Container>
  )
}

function PersonaAgentSettings({ agentId }: { agentId: string }) {
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  const social = useSocialPersonas(heard)
  const directory = heard && personaSettingsDirectory(heard, social?.ids)
  const waitingForPair =
    !social &&
    directory?.links.some((link) => link.directUserId === agentId || link.socialUserId === agentId)
  const group = waitingForPair ? undefined : directory?.find(agentId)
  return (
    <SettingsShell
      heard={heard}
      active="/agents"
      title={
        group ? `${group.name.replace(/\s+·\s+Direct Chat$/i, '')} settings` : 'Agent settings'
      }
      closeHref="/agents"
    >
      {social?.error && <p role="alert">{social.error}</p>}
      {heard && directory && group ? (
        <PersonaSettingsOverview
          key={group.id}
          group={group}
          connection={(roomId) => <ManagementConnection heard={heard} roomId={roomId} />}
          sharing={
            group.rooms.some((room) => room.feed === 'Shared' || room.feed === 'Invited') && (
              <PrivateAgentSharing heard={heard} userId={group.id} />
            )
          }
          grouping={
            <PersonaGrouping
              heard={heard}
              group={group}
              connectorSocialIds={social?.ids ?? []}
              candidates={directory.groupingCandidates(group)}
              linked={directory.links.some((link) => link.directUserId === group.id)}
            />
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
