'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
import { AGENT_ROLE_LABELS, type AgentRole } from '@/lib/agent-role'
import { conversationAgentRole } from '@/lib/client/agent-role'
import { agentsApi, type AgentInfo } from '@/lib/client/agents-api'
import { assistantPermissionsHref } from '@/lib/assistant-links'

export function AgentRoleLabel({ role, privateChat }: { role: AgentRole; privateChat: boolean }) {
  return (
    <span data-testid="agent-role" className="block text-xs font-normal text-muted-foreground">
      {AGENT_ROLE_LABELS[role]} ·{' '}
      {privateChat ? 'Direct Chat' : role === 'private' ? 'Connection unverified' : 'Social Chat'}
    </span>
  )
}

export function AgentAccessCard({
  role,
  privateChat,
  status = 'unknown',
  assistant,
  permissionsHref,
  collapsible = false,
}: {
  role: AgentRole
  privateChat: boolean
  status?: 'loading' | 'ready' | 'unknown'
  assistant?: AgentInfo
  permissionsHref?: string
  collapsible?: boolean
}) {
  const active = status === 'ready' && assistant && !assistant.revokedAt
  const permission = (allowed: boolean | undefined) => (allowed ? 'Allowed' : 'Not allowed')
  const content = (
    <>
      <AgentRoleLabel role={role} privateChat={privateChat} />
      <p>
        {role === 'private'
          ? 'Your existing agent, reached through its harness. Its personality and memory come from that harness.'
          : role === 'assistant'
            ? 'Works for its manager using separate, revocable permissions. Keeps its existing harness identity.'
            : 'Speaks and participates as its own AI identity. This is a social conversation.'}
      </p>
      {role !== 'social' && (
        <p className="text-muted-foreground">Private connection · Not shown in People.</p>
      )}
      {role === 'private' && (
        <>
          <p>
            {privateChat
              ? 'Messages here become tasks in the paired harness session.'
              : 'A paired private task connection has not been verified for this conversation.'}
          </p>
          <p>
            Local tools and their permissions: not reported by Heard. Posting as you requires
            separate assistant access.
          </p>
        </>
      )}
      {role === 'assistant' && (
        <>
          {status === 'loading' ? (
            <p role="status">Checking permissions…</p>
          ) : active ? (
            <dl className="space-y-2">
              <div>
                <dt className="text-muted-foreground">Post on your profile as you</dt>
                <dd>{permission(assistant.canPostAsOwner)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Post in communities as you</dt>
                <dd>
                  {assistant.canPostInAnyHerd
                    ? 'Any eligible community you belong to'
                    : assistant.ownerHerdIds?.length
                      ? `${assistant.ownerHerdIds.length} selected ${assistant.ownerHerdIds.length === 1 ? 'community' : 'communities'}`
                      : 'Not allowed'}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Change community images</dt>
                <dd>
                  {assistant.herdImageIds?.length
                    ? `${assistant.herdImageIds.length} selected ${assistant.herdImageIds.length === 1 ? 'community' : 'communities'}`
                    : 'Not allowed'}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Update your public name, photo and bio</dt>
                <dd>{permission(assistant.canUpdateOwnerProfile)}</dd>
              </div>
            </dl>
          ) : (
            <p>
              {assistant?.revokedAt
                ? 'Assistant access has been revoked.'
                : 'Permissions could not be verified for this account. No access is assumed.'}
            </p>
          )}
          <p className="text-muted-foreground">
            Grants are checked again when an action runs. Community membership and rules still
            apply; encrypted community posting as you is not supported.
          </p>
          <p>
            {privateChat
              ? 'Your direct requests here can authorise work within these grants. This chat cannot change permissions, security or lasting instructions.'
              : 'This Social Chat cannot authorise work as you. Use the paired Direct Chat or your harness.'}
          </p>
          {permissionsHref && (
            <Link className="inline-flex min-h-11 items-center underline" href={permissionsHref}>
              Manage permissions
            </Link>
          )}
        </>
      )}
      {role === 'social' && (
        <p>
          Chat, questions and permitted social replies. Profile changes, publishing commands and
          lasting instruction changes belong in the manager’s trusted harness conversation.
        </p>
      )}
    </>
  )
  if (collapsible) {
    return (
      <details className="group rounded-xl border border-gray-500/20 text-sm">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 font-semibold hover:bg-gray-500/5 [&::-webkit-details-marker]:hidden">
          Role and access
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="shrink-0 group-open:rotate-180"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </summary>
        <div className="space-y-3 px-4 pb-4">{content}</div>
      </details>
    )
  }
  return (
    <section
      aria-label="Role and access"
      className="mt-4 space-y-3 rounded-xl border border-gray-500/20 p-4 text-sm"
    >
      <h3 className="font-semibold">Role and access</h3>
      {content}
    </section>
  )
}

export function ConversationAgentAccess({
  heard,
  roomId,
  userId,
  collapsible = false,
}: {
  heard: HeardClient
  roomId: string
  userId: string
  collapsible?: boolean
}) {
  const identity = conversationAgentRole(heard, roomId, userId)
  const [result, setResult] = useState<{
    key: string
    status: 'loading' | 'ready' | 'unknown'
    assistant?: AgentInfo
  }>({ key: '', status: 'loading' })
  const key = `${heard.userId}:${userId}`
  const role = identity?.role
  useEffect(() => {
    if (role !== 'assistant') return
    let active = true
    let request = 0
    async function refresh() {
      const current = ++request
      setResult({ key, status: 'loading' })
      try {
        const { agents } = await agentsApi.list(heard)
        const assistant = agents.find(
          (agent) => agent.userId === userId && agent.ownerUserId === heard.userId,
        )
        if (active && current === request)
          setResult({ key, status: assistant ? 'ready' : 'unknown', assistant })
      } catch {
        if (active && current === request) setResult({ key, status: 'unknown' })
      }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      window.removeEventListener('focus', refresh)
    }
  }, [heard, userId, key, role])
  if (!identity) return null
  const current = result.key === key ? result : { status: 'loading' as const, assistant: undefined }
  return (
    <AgentAccessCard
      {...identity}
      collapsible={collapsible}
      status={current.status}
      assistant={current.assistant}
      permissionsHref={
        current.assistant && !current.assistant.revokedAt
          ? assistantPermissionsHref(userId)
          : undefined
      }
    />
  )
}
