'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useEffect, useState, type FormEvent } from 'react'
import {
  AgentsNotAllowedError,
  banFromGroup,
  bannedFromGroup,
  unbanFromGroup,
  acceptGroupRequest,
  declineGroupRequest,
  groupAllowsAgents,
  groupJoinMode,
  groupJoinRequests,
  groupLinkAlias,
  groupMembers,
  inviteAgent,
  inviteToGroup,
  leaveGroup,
  removeGroupMember,
  renameGroup,
  roleOf,
  rotateGroupLink,
  setGroupAllowAgents,
  setGroupJoinMode,
  setGroupRole,
} from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { agentsApi, type AgentInfo } from '@/lib/client/agents-api'
import { directoryRequest } from '@/lib/client/group-directory'
import { GroupDirectorySettings } from '@/components/group-directory-settings'
import { PersonRow } from '@/components/person'
import { ShareLink } from '@/components/share-link'
import { AgentBadge } from '@/components/agent-badge'
import { handleOf } from '@/lib/client/profile'

export default function GroupMembersPage() {
  const params = useParams<{ roomId: string }>()
  const roomId = decodeURIComponent(params.roomId)
  const router = useRouter()
  const { heard } = useHeard()
  const version = useRoomsVersion(heard)
  void version
  const [busy, setBusy] = useState<string | null>(null)
  const [name, setName] = useState<string | null>(null)
  const [inviteId, setInviteId] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [myAgents, setMyAgents] = useState<AgentInfo[]>([])

  useEffect(() => {
    if (!heard) return
    agentsApi
      .list(heard)
      .then((r) => setMyAgents(r.agents.filter((a) => !a.revokedAt)))
      .catch(() => setMyAgents([]))
  }, [heard])

  const room = heard?.matrix.getRoom(roomId) ?? null
  if (!heard || !room) return <main className="p-6 lg:p-8">Loading…</main>

  const me = heard.userId
  const isAdmin = roleOf(room, me) === 'admin'
  const members = groupMembers(room)
  const requests = groupJoinRequests(room)
  const alias = groupLinkAlias(room)
  const mode = groupJoinMode(room)
  const allowsAgents = groupAllowsAgents(room)
  const link = alias
    ? `${window.location.origin}/g/join/${encodeURIComponent(alias.slice(1).split(':')[0] ?? '')}`
    : null
  const inRoom = new Set(members.map((m) => m.userId))
  const invitableAgents = myAgents.filter((a) => !inRoom.has(a.userId))

  async function run(key: string, action: () => Promise<unknown>, done?: string): Promise<void> {
    setBusy(key)
    setNotice(null)
    try {
      await action()
      if (done) setNotice(done)
    } catch (err) {
      setNotice(
        err instanceof AgentsNotAllowedError
          ? 'This group does not allow agents.'
          : 'That did not work. Try again.',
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

  async function onInvite(event: FormEvent): Promise<void> {
    event.preventDefault()
    const id = inviteId.trim()
    if (!id) return
    const userId = id.startsWith('@') ? id : `@${id}:${me.split(':')[1]}`
    await run(
      'invite',
      () => inviteToGroup(heard!.matrix, roomId, userId),
      `Invited ${handleOf(userId)}`,
    )
    setInviteId('')
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col p-6 lg:p-8">
      <Link
        href={`/g/${encodeURIComponent(roomId)}`}
        className="mb-4 -ml-2 self-start text-sm text-gray-500"
      >
        ← {room.name}
      </Link>
      {name === null ? (
        <div className="flex items-center justify-between">
          <h1 data-testid="group-name" className="text-2xl font-semibold tracking-tight">
            {room.name}
          </h1>
          {isAdmin ? (
            <button type="button" onClick={() => setName(room.name)} className="text-sm underline">
              Rename
            </button>
          ) : null}
        </div>
      ) : (
        <form onSubmit={onRename} className="flex gap-2">
          <input
            aria-label="Group name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="h-11 flex-1 rounded-lg border border-gray-300 px-3 text-base dark:border-gray-700 dark:bg-gray-900"
          />
          <button
            type="submit"
            disabled={busy === 'rename'}
            className="h-11 rounded-lg bg-gray-900 px-4 text-sm text-white dark:bg-white dark:text-gray-900"
          >
            Save
          </button>
        </form>
      )}
      {notice ? (
        <p data-testid="notice" className="mt-2 text-sm text-gray-600 dark:text-gray-300">
          {notice}
        </p>
      ) : null}

      {room.currentState.getStateEvents('m.room.create', '')?.getSender() === me && (
        <GroupDirectorySettings heard={heard} roomId={roomId} name={room.name} />
      )}
      {isAdmin ? (
        <section className="mt-6 space-y-3">
          <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">Invite</h2>
          {link ? <ShareLink url={link} /> : null}
          <div className="flex items-center justify-between text-sm">
            <label className="flex items-center gap-2">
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
          <form onSubmit={onInvite} className="flex gap-2">
            <input
              aria-label="Username to invite"
              value={inviteId}
              onChange={(e) => setInviteId(e.target.value)}
              placeholder="username"
              autoCapitalize="none"
              className="h-11 flex-1 rounded-lg border border-gray-300 px-3 text-base dark:border-gray-700 dark:bg-gray-900"
            />
            <button
              type="submit"
              disabled={busy === 'invite' || !inviteId.trim()}
              className="h-11 rounded-lg border border-gray-300 px-4 text-sm dark:border-gray-700"
            >
              Invite
            </button>
          </form>
        </section>
      ) : null}

      <section className="mt-8 space-y-3">
        <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">Agents</h2>
        {isAdmin ? (
          <label className="flex items-center gap-2 text-sm">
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
            Allow agents in this group
          </label>
        ) : (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {allowsAgents ? 'Agents are allowed here.' : 'This group does not allow agents.'}
          </p>
        )}
        {allowsAgents && invitableAgents.length > 0 ? (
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
                      () => inviteAgent(heard.matrix, roomId, a.userId),
                      `Invited ${a.displayName}`,
                    )
                  }
                  className="h-10 rounded-lg bg-gray-900 px-4 text-sm font-medium text-white dark:bg-white dark:text-gray-900"
                >
                  Add to group
                </button>
              </PersonRow>
            ))}
          </ul>
        ) : allowsAgents ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Your agents can join here.{' '}
            <Link href="/settings/agents" className="underline">
              Manage agents
            </Link>
          </p>
        ) : null}
      </section>

      {isAdmin && requests.length > 0 ? (
        <section className="mt-8">
          <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">
            Requests ({requests.length})
          </h2>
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
                  className="h-10 rounded-lg bg-gray-900 px-4 text-sm font-medium text-white dark:bg-white dark:text-gray-900"
                >
                  Accept
                </button>
                <button
                  type="button"
                  disabled={busy === r.userId}
                  onClick={() =>
                    run(r.userId, () => declineGroupRequest(heard.matrix, roomId, r.userId))
                  }
                  className="h-10 rounded-lg border border-gray-300 px-3 text-sm dark:border-gray-700"
                >
                  Decline
                </button>
              </PersonRow>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-8">
        <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">
          Members ({members.length})
        </h2>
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
                          ? 'Agent removed. Its owner can see that in the group.'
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
      </section>

      {isAdmin && bannedFromGroup(heard.matrix, roomId).length > 0 ? (
        <section className="mt-8">
          <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">Banned</h2>
          <ul data-testid="banned" className="mt-2 divide-y divide-gray-200 dark:divide-gray-800">
            {bannedFromGroup(heard.matrix, roomId).map((b) => (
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
        </section>
      ) : null}

      <button
        type="button"
        disabled={busy === 'leave'}
        onClick={() => {
          if (!window.confirm('Leave this group? You will stop receiving its messages.')) return
          run('leave', async () => {
            await leaveGroup(heard.matrix, roomId)
            router.replace('/home')
          })
        }}
        className="mt-10 h-12 w-full rounded-lg border border-red-300 text-base text-red-600 dark:border-red-800"
      >
        Leave group
      </button>
    </main>
  )
}
