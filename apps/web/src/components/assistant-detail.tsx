'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import type { AgentInfo } from '@/lib/client/agents-api'
import { assistantPermissionsHref } from '@/lib/assistant-links'
import {
  AssistantPermissions,
  type AssistantPermissionsValue,
  type AssistantHerdChoice,
} from './assistant-permissions'

export function AssistantDirectory({ agents }: { agents: AgentInfo[] }) {
  if (!agents.length)
    return (
      <p className="py-4 text-sm text-muted-foreground">
        No publishing assistants yet. Add one below to get started.
      </p>
    )
  return (
    <ul data-testid="agents" className="divide-y divide-gray-500/20">
      {agents.map((agent) => (
        <li
          key={agent.userId}
          data-testid="agent-row"
          className="flex flex-wrap items-center justify-between gap-3 py-4"
        >
          <div className="min-w-0 flex-1 basis-48">
            <h2 className="break-words font-semibold">{agent.displayName}</h2>
            <p className="break-words text-sm text-muted-foreground">
              {agent.runtimeLabel || 'Publishing assistant'}
              {agent.revokedAt ? ' · Access revoked' : ''}
            </p>
          </div>
          <Link
            href={assistantPermissionsHref(agent.userId) + '?from=assistants'}
            aria-label={`Permissions for ${agent.displayName}`}
            className="inline-flex min-h-11 items-center rounded-full border px-4 text-sm"
          >
            Permissions
          </Link>
        </li>
      ))}
    </ul>
  )
}

export function AssistantDetail({
  agent,
  herds,
  busy,
  onSave,
  onRotate,
  onRevoke,
  setup,
  chat,
}: {
  agent: AgentInfo
  herds: AssistantHerdChoice[]
  busy?: boolean
  onSave: (value: AssistantPermissionsValue) => Promise<void>
  onRotate: () => Promise<void>
  onRevoke: () => Promise<void>
  setup?: ReactNode
  chat?: ReactNode
}) {
  const [saving, setSaving] = useState(false)
  return (
    <section data-testid="agents" className="min-w-0">
      <div data-testid="agent-row">
        <header className="mb-6 min-w-0">
          <h2 className="break-words text-xl font-semibold">{agent.displayName}</h2>
          <p className="mt-1 break-words text-sm text-muted-foreground">
            Publishing assistant{agent.runtimeLabel ? ` · ${agent.runtimeLabel}` : ''}
          </p>
          <p className="mt-1 break-all text-xs text-muted-foreground">{agent.userId}</p>
        </header>
        {agent.revokedAt ? (
          <p role="status" className="text-sm">
            This assistant’s access has been revoked.
          </p>
        ) : (
          <>
            {chat}
            <fieldset disabled={busy} className="min-w-0">
              <AssistantPermissions
                value={{
                  canPostAsOwner: agent.canPostAsOwner,
                  canPostInAnyHerd: agent.canPostInAnyHerd ?? false,
                  herdImageIds: agent.herdImageIds ?? [],
                  ownerHerdIds: agent.ownerHerdIds ?? [],
                  canUpdateOwnerProfile: agent.canUpdateOwnerProfile ?? false,
                }}
                herds={herds}
                usesSession={agent.postAsOwnerUsesSession}
                onSave={async (value) => {
                  setSaving(true)
                  try {
                    await onSave(value)
                  } finally {
                    setSaving(false)
                  }
                }}
              />
            </fieldset>
            <details className="mt-8 border-t border-gray-500/25 pt-2">
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
                Connection and access
              </summary>
              <p className="my-2 text-sm text-muted-foreground">
                Reconnect this assistant or remove its access.
              </p>
              <div className="flex flex-wrap gap-4 text-sm">
                <button
                  type="button"
                  disabled={busy || saving}
                  onClick={onRotate}
                  className="min-h-11 underline disabled:opacity-50"
                >
                  New token
                </button>
                <button
                  type="button"
                  disabled={busy || saving}
                  onClick={onRevoke}
                  className="min-h-11 text-red-600 underline disabled:opacity-50"
                >
                  Revoke
                </button>
              </div>
              {setup}
            </details>
          </>
        )}
      </div>
    </section>
  )
}
