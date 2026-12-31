'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { isPersonaUserId, localpart, type HeardClient } from '@heard/core'
import { personaSettingsDirectory, type PersonaSettingsGroup } from '@/lib/client/persona-settings'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { useHarnessDirectory } from '@/lib/client/use-harness-directory'
import { useSocialPersonas } from '@/lib/client/use-social-personas'
import { PersonaArtwork } from './persona-artwork'
import { AssistantSettings } from './assistant-settings'
import { PrivateAgentSharing } from './private-agent-sharing'
import { AgentIdentitySettings } from './agent-identity-settings'
import { AddDirectChat } from './add-direct-chat'
import { LivenAgentSettings } from './liven-account-settings'
import { profileExtension } from '@/plugins/installed-profile'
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
  sharing,
  artwork,
  owner,
}: {
  group: PersonaSettingsGroup
  socialPresence: ReturnType<typeof useAgentPresence>
  renderProfile: RenderProfile
  connection: (roomId: string) => ReactNode
  sharing?: ReactNode
  artwork?: ReactNode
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
          description="Your private chat for managing this agent."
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
          social
            ? 'Your agent’s social persona on Heard.'
            : 'No public persona linked to this agent.'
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
          <dl className="space-y-2 text-sm">
            <ConnectionField label="Account" value={social.userId} />
            {social.runtime && <ConnectionField label="Runtime" value={social.runtime} />}
          </dl>
        ) : (
          <AgentIdentitySettings owner={owner} directUserId={group.id} name={group.name} />
        )}
      </SettingsSection>
      {artwork}
      <LivenAgentSettings
        key={group.id}
        social={social?.userId}
        agents={[...(social ? [social.userId] : []), ...rooms.map((room) => room.userId)]}
      />
      {profileExtension && (
        <profileExtension.AgentSettings group={group} owner={owner} renderProfile={renderProfile} />
      )}
    </>
  )
}

function PersonaAgentSettings({ agentId }: { agentId: string }) {
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  const social = useSocialPersonas(heard)
  const reports = useHarnessDirectory(heard)
  const directory = heard && personaSettingsDirectory(heard, social?.ids, reports)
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
          artwork={<PersonaArtwork heard={heard} group={group} />}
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
