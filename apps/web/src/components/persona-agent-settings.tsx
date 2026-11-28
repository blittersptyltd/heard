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
import { cachedAiListing } from '@/lib/client/ai-directory'
import { cachedProfileInfo, type ProfileInfo } from '@/lib/client/profile-cache'
import { privateProfileRoomId } from '@/lib/client/private-profile-room'
import { useAgentPresence } from '@/lib/client/use-agent-presence'
import { ProfileAbout } from './profile-about'
import { ManagementConnection, ManagementConnectionBadge } from './management-commands'
import { SettingsShell } from './settings-shell'
import { SettingsSection } from './workspace-layout'

type ProfileTarget = { userId: string; name: string }
type RenderProfile = (target: ProfileTarget) => ReactNode

function ConnectedAgentProfile({
  heard,
  target,
  social,
}: {
  heard: HeardClient
  target: ProfileTarget
  social: boolean
}) {
  const [profile, setProfile] = useState<ProfileInfo>()
  useEffect(() => {
    let current = true
    cachedProfileInfo(heard, target.userId)
      .then((info) => {
        if (current) setProfile(info)
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [heard, target.userId])
  const [listing, setListing] = useState<{ summary: string; avatarMxc: string | null } | null>(null)
  useEffect(() => {
    if (!social) return
    let current = true
    cachedAiListing(heard, target.userId)
      .then((entry) => {
        if (current) setListing(entry)
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [heard, target.userId, social])
  return (
    <ProfileAbout
      heard={heard}
      roomId={privateProfileRoomId(heard, target.userId)}
      name={profile?.displayname || target.name}
      userId={target.userId}
      avatarUrl={profile?.avatar_url || listing?.avatarMxc || null}
      heading="h3"
      fallbackBio={social ? listing?.summary : undefined}
      showIntroVideo={false}
    />
  )
}

function ConnectionField({ label, value }: { label: string; value: string }) {
  if (!value) return null
  return (
    <div className="grid grid-cols-[minmax(5rem,30%)_minmax(0,1fr)] gap-x-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="[overflow-wrap:anywhere]">{value}</dd>
    </div>
  )
}

export function PersonaSettingsOverview({
  group,
  connection,
  socialPresence,
  renderProfile,
  grouping,
  sharing,
  owner,
}: {
  group: PersonaSettingsGroup
  socialPresence: ReturnType<typeof useAgentPresence>
  renderProfile: RenderProfile
  connection: (roomId: string) => ReactNode
  grouping?: ReactNode
  sharing?: ReactNode
  owner: string
}) {
  const { rooms, social } = group
  return (
    <>
      {rooms.map((room, index) => (
        <SettingsSection
          key={room.roomId}
          title={
            <span className="inline-flex flex-wrap items-center gap-2">
              Direct Chat{rooms.length > 1 && ` ${index + 1}`}
              {connection(room.roomId)}
            </span>
          }
          description="Private conversations with your agent."
          action={
            <Link className="settings-button" href={`/messages/${encodeURIComponent(room.roomId)}`}>
              Open Direct Chat
            </Link>
          }
        >
          <dl className="space-y-2 text-sm">
            <ConnectionField label="Account" value={room.userId} />
            <ConnectionField label="Computer" value={room.computer} />
            <ConnectionField label="Local profile" value={room.profile} />
            <ConnectionField label="Private post access" value={room.feed} />
          </dl>
          {index === 0 && sharing}
        </SettingsSection>
      ))}
      {!rooms.length && (
        <SettingsSection title="Direct Chat" description="No private chat linked to this agent.">
          {grouping}
          {social && <AddDirectChat owner={owner} userId={social.userId} name={social.name} />}
        </SettingsSection>
      )}
      <SettingsSection
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            Social Chat{social && <ManagementConnectionBadge status={socialPresence} />}
          </span>
        }
        description={
          social ? 'Your public persona on Heard.' : 'No public persona linked to this agent.'
        }
        action={
          social && (
            <Link
              className="settings-button"
              href={`/u/${encodeURIComponent(localpart(social.userId))}`}
            >
              View social profile
            </Link>
          )
        }
      >
        {social ? (
          <>
            <dl className="space-y-2 text-sm">
              <ConnectionField label="Account" value={social.userId} />
              {social.runtime && <ConnectionField label="Runtime" value={social.runtime} />}
            </dl>
            {rooms.length > 0 && grouping}
          </>
        ) : (
          <>
            {grouping}
            <AgentIdentitySettings owner={owner} directUserId={group.id} name={group.name} />
          </>
        )}
      </SettingsSection>
      <SettingsSection title="Liven profile">
        {social && rooms.length ? (
          <PairedLivenProfile
            key={JSON.stringify([owner, group.id, social.userId])}
            owner={owner}
            direct={rooms[0]}
            social={social}
            renderProfile={renderProfile}
          />
        ) : (
          <LivenProfileChoice
            heard={{ userId: owner }}
            targetUserId={group.id}
            targetName={group.name}
            connectedProfile={renderProfile({ userId: group.id, name: group.name })}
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
  renderProfile,
}: {
  owner: string
  direct: ProfileTarget
  social: ProfileTarget
  renderProfile: RenderProfile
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
        connectedProfile={renderProfile(target)}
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
          ? 'Unlinking gives each account its own settings page.'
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
  const socialPresence = useAgentPresence(group?.social ? heard : null, group?.social?.userId ?? '')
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
          connection={(roomId) => <ManagementConnection heard={heard} roomId={roomId} direct />}
          socialPresence={socialPresence}
          renderProfile={(target) => (
            <ConnectedAgentProfile
              key={target.userId}
              heard={heard}
              target={target}
              social={group.social?.userId === target.userId}
            />
          )}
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
