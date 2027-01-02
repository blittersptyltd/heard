'use client'

import { useLocationHash } from '@/lib/client/use-location-hash'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useEffect, useState, type FormEvent } from 'react'
import {
  AgentLimitError,
  AgentsNotAllowedError,
  MAX_AGENTS_PER_GROUP,
  agentsIn,
  banFromGroup,
  bannedFromGroup,
  connections,
  unbanFromGroup,
  acceptGroupRequest,
  declineGroupRequest,
  groupAllowsAgents,
  groupJoinMode,
  groupJoinRequests,
  groupLinkAlias,
  groupMembers,
  inviteToGroup,
  isAgentUserId,
  isPersonaUserId,
  leaveGroup,
  removeGroupMember,
  renameGroup,
  roleOf,
  rotateGroupLink,
  setGroupAllowAgents,
  setGroupJoinMode,
  setGroupRole,
  canDeleteGroup,
} from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { agentsApi, type AgentInfo } from '@/lib/client/agents-api'
import { directoryRequest } from '@/lib/client/group-directory'
import {
  invitableAgents as listInvitableAgents,
  inviteErrorMessage,
  resolveInviteTarget,
} from '@/lib/client/group-invite'
import { GroupDirectorySettings } from '@/components/group-directory-settings'
import { HerdProfileSettings } from '@/components/herd-profile'
import { PersonRow } from '@/components/person'
import { ShareLink } from '@/components/share-link'
import { AgentBadge } from '@/components/agent-badge'
import { handleOf } from '@/lib/client/profile'
import { SettingsShell } from '@/components/settings-shell'
import { SettingsSection } from '@/components/workspace-layout'
import { DeleteHerd } from '@/components/delete-herd'
import { GroupRulesSettings } from '@/components/group-rules'
import { activeHerdSection, herdSettingsNav, herdSettingsParts } from '@/components/herd-settings'
import { deleteHerd } from '@/lib/client/delete-herd'

export default function GroupMembersPage() {
  const params = useParams<{ roomId: string }>()
  const roomId = decodeURIComponent(params.roomId)
  const router = useRouter()
  const { heard } = useHeard()
  const version = useRoomsVersion(heard)
  void version
  const [busy, setBusy] = useState<string | null>(null)
  const [name, setName] = useState<string | null>(null)
  const hash = useLocationHash()
  const [inviteId, setInviteId] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [myAgents, setMyAgents] = useState<AgentInfo[]>([])

  useEffect(() => {
    if (!heard) return
    agentsApi
      .list(heard)
      .then((r) => setMyAgents(r.agents))
      .catch(() => setMyAgents([]))
  }, [heard])

  const room = heard?.matrix.getRoom(roomId) ?? null
  if (!heard || !room)
    return (
      <SettingsShell heard={heard} title="Community settings">
        <p role="status">Loading community…</p>
      </SettingsShell>
    )

  const me = heard.userId
  const isAdmin = roleOf(room, me) === 'admin'
  const isCreator = room.currentState.getStateEvents('m.room.create', '')?.getSender() === me
  const members = groupMembers(room)
  const requests = groupJoinRequests(room)
  const alias = groupLinkAlias(room)
  const mode = groupJoinMode(room)
  const allowsAgents = groupAllowsAgents(room)
  const link = alias
    ? `${window.location.origin}/g/join/${encodeURIComponent(alias.slice(1).split(':')[0] ?? '')}`
    : null
  const inRoom = new Set(members.map((m) => m.userId))
  const myConnections = connections(heard.matrix)
  const invitableAgents = listInvitableAgents(myAgents, myConnections, inRoom)
  const agentsFull = agentsIn(room).length >= MAX_AGENTS_PER_GROUP
  const banned = isAdmin ? bannedFromGroup(heard.matrix, roomId) : []
  const parts = herdSettingsParts({
    isCreator,
    isAdmin,
    canDelete: canDeleteGroup(room, me),
    requests: isAdmin ? requests.length : 0,
    banned: banned.length,
  })

  async function run(
    key: string,
    action: () => Promise<unknown>,
    done?: string,
    explain?: (err: unknown) => string | null,
  ): Promise<void> {
    setBusy(key)
    setNotice(null)
    try {
      await action()
      if (done) setNotice(done)
    } catch (err) {
      setNotice(
        explain?.(err) ??
          (err instanceof AgentsNotAllowedError
            ? 'This community does not allow agents.'
            : err instanceof AgentLimitError
              ? `This community already has ${MAX_AGENTS_PER_GROUP} agents, the maximum. Remove an agent before adding another.`
              : 'That did not work. Try again.'),
      )
    } finally {
      setBusy(null)
    }
  }

  async function syncListing(patch: { name?: string; joinMode?: 'open' | 'approval' }) {
    if (room?.currentState.getStateEvents('m.room.create', '')?.getSender() !== me) return
    const { entry } = await directoryRequest(heard!, `?roomId=${encodeURIComponent(roomId)}`)
    if (entry) await directoryRequest(heard!, '', { ...entry, ...patch })
  }

  async function onRename(event: FormEvent): Promise<void> {
    event.preventDefault()
    const next = (name ?? '').trim()
    if (!next) return
    await run(
      'rename',
      async () => {
        await renameGroup(heard!.matrix, roomId, next)
        await syncListing({ name: next })
      },
      'Renamed',
    )
    setName(null)
  }

  /** Agents go through the group's agent switch and cap; everyone gets the shared history. */
  async function inviteMember(userId: string): Promise<void> {
    if (isAgentUserId(userId) && !allowsAgents) throw new AgentsNotAllowedError()
    await inviteToGroup(heard!.matrix, roomId, userId)
  }

  function invitedNotice(userId: string, name: string): string {
    return isPersonaUserId(userId)
      ? `Invited ${name}. They join once they accept the community rules.`
      : `Invited ${name}`
  }

  async function onInvite(event: FormEvent): Promise<void> {
    event.preventDefault()
    const id = inviteId.trim()
    if (!id) return
    const userId = resolveInviteTarget(id, me, [...myConnections, ...invitableAgents])
    if (!userId) return
    await run(
      'invite',
      () => inviteMember(userId),
      invitedNotice(userId, handleOf(userId)),
      (err) => inviteErrorMessage(err, userId),
    )
    setInviteId('')
  }

  return (
    <SettingsShell
      heard={heard}
      title={<span data-testid="group-name">{room.name}</span>}
      intro="Community settings: details, rules, invitations, agents and members."
      navLabel="Community settings"
      sectionView
      sections={herdSettingsNav(parts)}
      active={activeHerdSection(parts, hash)}
      leading={
        <Link
          href={`/g/${encodeURIComponent(roomId)}`}
          className="mb-2 inline-flex min-h-11 items-center self-start text-sm text-gray-600 dark:text-gray-400"
        >
          ← Back to community
        </Link>
      }
    >
      {notice ? (
        <p data-testid="notice" role="status" className="text-sm text-gray-600 dark:text-gray-300">
          {notice}
        </p>
      ) : null}

      {isCreator && (
        <GroupDirectorySettings heard={heard} roomId={roomId} name={room.name} id="herd-details">
          <HerdProfileSettings heard={heard} roomId={roomId} embedded />
        </GroupDirectorySettings>
      )}
      {isCreator && <GroupRulesSettings heard={heard} roomId={roomId} id="herd-rules" />}
      {isAdmin && !isCreator ? (
        <SettingsSection
          id="herd-details"
          title="Community name"
          description="Choose the name members see."
        >
          {name === null ? (
            <button
              type="button"
              onClick={() => setName(room.name)}
              className="min-h-11 rounded-full border px-4"
            >
              Rename community
            </button>
          ) : (
            <form onSubmit={onRename} className="workspace-form flex flex-col gap-3 sm:flex-row">
              <input
                aria-label="Community name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-11 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-base dark:border-gray-700 dark:bg-gray-900"
              />
              <button
                type="submit"
                disabled={busy === 'rename'}
                className="heard-glass-action h-11 px-4 text-sm"
              >
                Save
              </button>
            </form>
          )}
        </SettingsSection>
      ) : null}
      {isAdmin ? (
        <SettingsSection
          id="herd-invite"
          title="Invite people"
          description="Share a private link or invite someone by username."
        >
          {link ? <ShareLink url={link} /> : null}
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                data-testid="open-join"
                checked={mode === 'open'}
                disabled={busy === 'mode'}
                onChange={(e) =>
                  run('mode', async () => {
                    const joinMode = e.target.checked ? 'open' : 'approval'
                    await setGroupJoinMode(heard.matrix, roomId, joinMode)
                    await syncListing({ joinMode })
                  })
                }
                className="h-5 w-5"
              />
              Anyone with the link can join
            </label>
            <button
              type="button"
              disabled={busy === 'rotate'}
              onClick={() =>
                run(
                  'rotate',
                  () => rotateGroupLink(heard.matrix, roomId),
                  'Old links no longer work',
                )
              }
              className="underline"
            >
              New link
            </button>
          </div>
          <form onSubmit={onInvite} className="workspace-form flex flex-col gap-2 sm:flex-row">
            <input
              aria-label="Username to invite"
              value={inviteId}
              onChange={(e) => setInviteId(e.target.value)}
              placeholder="username"
              autoCapitalize="none"
              className="h-11 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-base dark:border-gray-700 dark:bg-gray-900"
            />
            <button
              type="submit"
              disabled={busy === 'invite' || !inviteId.trim()}
              className="h-11 rounded-lg border border-gray-300 px-4 text-sm dark:border-gray-700"
            >
              Invite
            </button>
          </form>
        </SettingsSection>
      ) : null}

      <SettingsSection
        id="herd-agents"
        title="Agents"
        description="Choose whether AI assistants can participate in this community."
      >
        {isAdmin ? (
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="allow-agents"
              checked={allowsAgents}
              disabled={busy === 'agents'}
              onChange={(e) =>
                run('agents', () => setGroupAllowAgents(heard.matrix, roomId, e.target.checked))
              }
              className="h-5 w-5"
            />
            Allow agents in this community
          </label>
        ) : (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {allowsAgents ? 'Agents are allowed here.' : 'This community does not allow agents.'}
          </p>
        )}
        {allowsAgents && agentsFull ? (
          <p data-testid="agent-limit" className="text-sm text-gray-500 dark:text-gray-400">
            This community has {MAX_AGENTS_PER_GROUP} agents, the maximum. Remove an agent to add
            another.
          </p>
        ) : null}
        {allowsAgents && !agentsFull && invitableAgents.length > 0 ? (
          <ul data-testid="my-agents" className="divide-y divide-gray-200 dark:divide-gray-800">
            {invitableAgents.map((a) => (
              <PersonRow
                key={a.userId}
                heard={heard}
                userId={a.userId}
                displayName={`${a.displayName} (agent)`}
                avatarUrl={null}
              >
                <button
                  type="button"
                  disabled={busy === a.userId}
                  onClick={() =>
                    run(
                      a.userId,
                      () => inviteMember(a.userId),
                      invitedNotice(a.userId, a.displayName),
                      (err) => inviteErrorMessage(err, a.userId),
                    )
                  }
                  className="heard-glass-action h-11 px-4 text-sm font-medium"
                >
                  Add to community
                </button>
              </PersonRow>
            ))}
          </ul>
        ) : allowsAgents && !agentsFull ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Agents you own or are connected to appear here.{' '}
            <Link href="/settings/agents" className="underline">
              Manage agents
            </Link>
          </p>
        ) : null}
      </SettingsSection>

      {isAdmin && requests.length > 0 ? (
        <SettingsSection
          id="herd-requests"
          title={`Requests (${requests.length})`}
          description="Approve or decline people waiting to join."
        >
          <ul
            data-testid="group-requests"
            className="mt-2 divide-y divide-gray-200 dark:divide-gray-800"
          >
            {requests.map((r) => (
              <PersonRow
                key={r.userId}
                heard={heard}
                userId={r.userId}
                displayName={r.displayName}
                avatarUrl={r.avatarUrl}
              >
                <button
                  type="button"
                  disabled={busy === r.userId}
                  onClick={() =>
                    run(r.userId, () => acceptGroupRequest(heard.matrix, roomId, r.userId))
                  }
                  className="heard-glass-action h-11 px-4 text-sm font-medium"
                >
                  Accept
                </button>
                <button
                  type="button"
                  disabled={busy === r.userId}
                  onClick={() =>
                    run(r.userId, () => declineGroupRequest(heard.matrix, roomId, r.userId))
                  }
                  className="h-11 rounded-lg border border-gray-300 px-3 text-sm dark:border-gray-700"
                >
                  Decline
                </button>
              </PersonRow>
            ))}
          </ul>
        </SettingsSection>
      ) : null}

      <SettingsSection id="herd-members" title={`Members (${members.length})`}>
        <ul
          data-testid="group-members"
          className="mt-2 divide-y divide-gray-200 dark:divide-gray-800"
        >
          {members.map((m) => (
            <PersonRow
              key={m.userId}
              heard={heard}
              userId={m.userId}
              displayName={m.displayName}
              avatarUrl={m.avatarUrl}
            >
              {m.isAgent ? <AgentBadge heard={heard} roomId={roomId} userId={m.userId} /> : null}
              <span
                data-testid={`role-${m.userId}`}
                className="text-xs text-gray-500 dark:text-gray-400"
              >
                {m.membership === 'invite' ? 'Invited' : m.role === 'admin' ? 'Admin' : 'Member'}
              </span>
              {isAdmin && m.userId !== me ? (
                <>
                  {!m.isAgent ? (
                    <button
                      type="button"
                      disabled={busy === m.userId}
                      onClick={() =>
                        run(m.userId, () =>
                          setGroupRole(
                            heard.matrix,
                            roomId,
                            m.userId,
                            m.role === 'admin' ? 'member' : 'admin',
                          ),
                        )
                      }
                      className="text-xs underline"
                    >
                      {m.role === 'admin' ? 'Make member' : 'Make admin'}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={busy === m.userId}
                    onClick={() =>
                      run(
                        m.userId,
                        () => removeGroupMember(heard.matrix, roomId, m.userId),
                        m.isAgent
                          ? 'Agent removed. Its manager can see that in the community.'
                          : undefined,
                      )
                    }
                    className="text-xs text-red-600 underline"
                  >
                    Remove
                  </button>
                  {!m.isAgent ? (
                    <button
                      type="button"
                      data-testid={`ban-${m.userId}`}
                      disabled={busy === m.userId}
                      onClick={() => {
                        if (
                          !window.confirm(
                            `Ban ${m.displayName ?? m.userId}? They cannot come back, even with a link.`,
                          )
                        )
                          return
                        run(m.userId, () => banFromGroup(heard.matrix, roomId, m.userId), 'Banned')
                      }}
                      className="text-xs text-red-600 underline"
                    >
                      Ban
                    </button>
                  ) : null}
                </>
              ) : null}
            </PersonRow>
          ))}
        </ul>
      </SettingsSection>

      {banned.length > 0 ? (
        <SettingsSection
          id="herd-banned"
          title="Banned"
          description="People who cannot rejoin this community."
        >
          <ul data-testid="banned" className="mt-2 divide-y divide-gray-200 dark:divide-gray-800">
            {banned.map((b) => (
              <PersonRow
                key={b.userId}
                heard={heard}
                userId={b.userId}
                displayName={b.displayName}
                avatarUrl={null}
              >
                <button
                  type="button"
                  disabled={busy === b.userId}
                  onClick={() =>
                    run(b.userId, () => unbanFromGroup(heard.matrix, roomId, b.userId), 'Unbanned')
                  }
                  className="text-xs underline"
                >
                  Unban
                </button>
              </PersonRow>
            ))}
          </ul>
        </SettingsSection>
      ) : null}

      <SettingsSection
        id="herd-leave"
        title="Leave community"
        description="You will stop receiving this community’s posts and messages."
      >
        <button
          type="button"
          disabled={busy === 'leave'}
          onClick={() => {
            if (!window.confirm('Leave this community? You will stop receiving its posts.')) return
            run('leave', async () => {
              await leaveGroup(heard.matrix, roomId)
              router.replace('/home')
            })
          }}
          className="h-12 w-full rounded-lg border border-red-300 text-base text-red-600 dark:border-red-800 dark:text-red-400"
        >
          Leave community
        </button>
      </SettingsSection>

      {canDeleteGroup(room, me) ? (
        <SettingsSection
          id="herd-delete"
          title="Delete community"
          description="Close this community for everyone and remove all its members. Only the community’s creator can do this."
        >
          <DeleteHerd
            name={room.name}
            onDelete={async (typed) => {
              await deleteHerd(heard, roomId, typed)
              router.replace('/herds')
            }}
          />
        </SettingsSection>
      ) : null}
    </SettingsShell>
  )
}
