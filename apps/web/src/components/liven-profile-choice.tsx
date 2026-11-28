'use client'
import Image from 'next/image'
import { existingAgentSetupPrompt } from '@/lib/existing-agent-setup'
import { LivenProfileLoading } from './liven-profile-loading'
import { useEffect, useState, useRef, useId, type ReactNode } from 'react'
import { z } from 'zod'
import type { HeardClient } from '@heard/core'
import { loadSession } from '@/lib/client/session'
import { livenAgentSetupPrompt } from '@/lib/client/liven-agent-prompt'

export async function readLivenProfileLink(
  owner: string,
  targetUserId: string,
  signal: AbortSignal,
) {
  const result = await fetch(
    targetUserId === owner
      ? '/api/liven/profile-link'
      : `/api/liven/profile-link?target=${encodeURIComponent(targetUserId)}`,
    {
      signal,
      headers: { Authorization: `Bearer ${loadSession()?.accessToken ?? ''}` },
      cache: 'no-store',
    },
  )
  if (!result.ok || !result.headers.get('content-type')?.includes('application/json'))
    throw new Error('Profile link check failed')
  return z
    .object({
      enabled: z.boolean(),
      active: z
        .object({
          intentId: z.uuid(),
          editUrl: z
            .url()
            .refine((url) => new URL(url).protocol === 'https:')
            .optional(),
        })
        .nullable()
        .optional(),
    })
    .parse(await result.json())
}

export function LivenProfileChoice({
  heard,
  targetUserId = heard.userId,
  targetName,
  onLinkedChange,
  onUnlinked,
  managedByYou = false,
  embedded = false,
  connectedProfile,
}: {
  heard: Pick<HeardClient, 'userId'>
  targetUserId?: string
  targetName?: string
  onUnlinked?: () => void
  onLinkedChange?: (linked: boolean) => void
  managedByYou?: boolean
  connectedProfile?: ReactNode
  embedded?: boolean
}) {
  const headingId = useId()
  const [availability, setAvailability] = useState<'loading' | 'ready' | 'unavailable' | 'error'>(
    'loading',
  )
  const [checkAttempt, setCheckAttempt] = useState(0)
  const [active, setActive] = useState<string | null>(null)
  const [editUrl, setEditUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const managed = targetUserId !== heard.userId
  const [setupResource, setSetupResource] = useState<string | undefined>()
  useEffect(() => {
    setSetupResource(undefined)
    setCopied(false)
    setCopyFailed(false)
  }, [targetUserId])
  const currentTarget = useRef(targetUserId)
  currentTarget.current = targetUserId
  const setupPrompt = livenAgentSetupPrompt(heard.userId, targetUserId, targetName, setupResource)
  async function copySetup() {
    setBusy(true)
    setError(null)
    try {
      let resource = setupResource
      if (!resource) {
        const response = await fetch('/api/liven/profile-link', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${loadSession()?.accessToken ?? ''}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            targetUserId,
            targetName,
            mode: 'create',
            agentSetup: true,
            autoApply: true,
          }),
        })
        if (!response.ok) throw new Error('Could not prepare the connection')
        const result = z
          .object({
            setupResource: z
              .url()
              .refine((value) => /^https:\/\/livenme\.app\/mcp\/setup\/[a-f0-9-]{36}$/.test(value)),
          })
          .parse(await response.json())
        if (currentTarget.current !== targetUserId) return
        resource = result.setupResource
        setSetupResource(resource)
      }
      await navigator.clipboard.writeText(
        livenAgentSetupPrompt(heard.userId, targetUserId, targetName, resource),
      )
      setCopied(true)
      setCopyFailed(false)
    } catch {
      setCopied(false)
      setCopyFailed(true)
      setError(
        'Could not copy the setup prompt. Retry, or copy the prepared prompt below if it is available.',
      )
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    const controller = new AbortController()
    async function check() {
      try {
        const body = await readLivenProfileLink(heard.userId, targetUserId, controller.signal)
        if (!controller.signal.aborted) {
          setAvailability(body.enabled ? 'ready' : 'unavailable')
          setActive(body.active?.intentId ?? null)
          setEditUrl(body.active?.editUrl ?? null)
          onLinkedChange?.(Boolean(body.active?.intentId))
        }
      } catch {
        if (!controller.signal.aborted) setAvailability('error')
      }
    }
    void check()
    return () => controller.abort()
  }, [onLinkedChange, checkAttempt, heard.userId, targetUserId])
  async function start(mode: 'select' | 'create') {
    if (availability !== 'ready' || busy) return
    setBusy(true)
    setError(null)
    try {
      const token = loadSession()?.accessToken
      if (!token) throw new Error('Sign in again')
      const result = await fetch('/api/liven/profile-link', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUserId, targetName, mode, autoApply: true }),
      })
      if (result.status === 403) {
        setError(
          managed
            ? 'Liven has not allowed Heard to link this agent yet. You can prepare its profile with the setup prompt, but linking needs Liven access to be enabled.'
            : 'Liven has not allowed this profile connection yet. Your Heard profile has not changed.',
        )
        setBusy(false)
        return
      }
      if (!result.ok || !result.headers.get('content-type')?.includes('application/json'))
        throw new Error('Connection failed')
      const body = z.object({ authorizationUrl: z.url() }).parse(await result.json())
      const destination = new URL(body.authorizationUrl)
      if (destination.protocol !== 'https:') throw new Error('Invalid connection')
      window.location.href = destination.href
    } catch {
      setError('Could not connect to Liven. Your Heard profile has not changed.')
      setBusy(false)
    }
  }
  async function unlink() {
    setBusy(true)
    setError(null)
    try {
      const result = await fetch(
        `/api/liven/profile-link/preview?intent=${encodeURIComponent(active ?? '')}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${loadSession()?.accessToken ?? ''}` },
        },
      )
      if (!result.ok) throw new Error('Unable to disconnect')
      setActive(null)
      onLinkedChange?.(false)
      onUnlinked?.()
    } catch {
      setError('Could not disconnect Liven. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  if (managed && availability === 'unavailable') {
    if (!managedByYou) return null
    return (
      <section
        className={
          embedded ? 'space-y-3' : 'mt-4 space-y-3 rounded-xl border border-gray-500/25 p-4'
        }
        aria-label="Liven connection"
      >
        <h3 className="font-semibold">Connect to Liven</h3>
        <p className="text-sm">
          Heard has not verified this agent’s Liven connection yet. Keep its connector online. Older
          connectors need an update using the existing account.
        </p>
        <button
          className="settings-button"
          onClick={() => {
            setAvailability('loading')
            setCheckAttempt((v) => v + 1)
          }}
        >
          Check connection again
        </button>
        <details>
          <summary className="min-h-11 cursor-pointer py-3 underline">
            Connection help for {targetName || 'this agent'}
          </summary>
          <label className="block text-sm">
            Give this to your trusted local agent or Manager
            <textarea
              className="mt-2 w-full rounded-lg border bg-transparent p-3 text-base"
              rows={6}
              readOnly
              value={existingAgentSetupPrompt(
                heard.userId,
                targetUserId,
                targetName || targetUserId,
                'liven',
              )}
            />
          </label>
        </details>
      </section>
    )
  }
  if (availability === 'loading')
    return (
      <div className="mt-4 py-3">
        <LivenProfileLoading compact label="Checking Liven connection…" />
      </div>
    )
  const Container = embedded ? 'div' : 'section'
  return (
    <Container
      className={
        embedded
          ? 'min-w-0 space-y-2 break-words'
          : `mt-4 min-w-0 max-w-full space-y-3 break-words ${active ? 'border-t border-gray-200 pt-2 dark:border-gray-700' : 'rounded-2xl border border-gray-200 p-4 dark:border-gray-700'}`
      }
      aria-labelledby={embedded ? undefined : headingId}
    >
      {!embedded && (
        <h2 id={headingId} className={active ? 'sr-only' : 'flex items-center gap-2 font-semibold'}>
          {!active && <Image src="/liven-logo.svg" alt="" width={24} height={24} />}
          Liven profile
        </h2>
      )}
      {!active && (!embedded || availability === 'ready') ? (
        <p className="text-sm text-muted-foreground">
          {embedded
            ? 'No Liven profile linked.'
            : managed
              ? 'Link an existing Liven character, or prepare one with your agent.'
              : 'Use your Liven name, photo and description on Heard.'}
        </p>
      ) : null}
      {availability === 'unavailable' ? (
        <p role="status" className="text-sm">
          Liven profile linking is not available yet. You can keep editing your Heard profile.
        </p>
      ) : null}
      {availability === 'error' ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm">
            Could not check Liven availability. Your Heard profile has not changed.
          </p>
          <button
            type="button"
            className="min-h-11 rounded-full border px-4 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => {
              setAvailability('loading')
              setCheckAttempt((attempt) => attempt + 1)
            }}
          >
            Try again
          </button>
        </div>
      ) : null}
      {active ? (
        <div className="space-y-3">
          {connectedProfile}
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <Image src="/liven-logo.svg" alt="" width={24} height={24} />
                <span>Connected to Liven</span>
              </span>
              <span className="underline underline-offset-4">Manage</span>
            </summary>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-0 text-xs">
              {editUrl ? (
                <a
                  className="inline-flex min-h-11 items-center rounded-md underline underline-offset-4 hover:text-muted-foreground"
                  href={editUrl}
                >
                  Edit in Liven
                </a>
              ) : null}
              <a
                className="inline-flex min-h-11 items-center rounded-md underline underline-offset-4 hover:text-muted-foreground"
                href={`/settings/profile/liven?intent=${encodeURIComponent(active)}`}
              >
                Adjust avatar crop
              </a>
              <button
                type="button"
                className="min-h-11 rounded-md text-muted-foreground underline underline-offset-4 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                disabled={busy}
                onClick={() => void unlink()}
              >
                Disconnect Liven
              </button>
            </div>
          </details>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-0 text-sm">
          {targetUserId === heard.userId ? (
            <a
              className="inline-flex min-h-11 items-center rounded-md underline underline-offset-4 hover:text-muted-foreground"
              href="#heard-basic-profile"
            >
              Keep basic Heard profile
            </a>
          ) : null}
          <button
            type="button"
            disabled={busy || availability !== 'ready'}
            aria-label={
              targetUserId === heard.userId ? 'Link existing Liven profile' : 'Link Liven profile'
            }
            className="min-h-11 rounded-md underline underline-offset-4 hover:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => void start('select')}
          >
            Link profile
          </button>
          {managed ? (
            <button
              type="button"
              className="min-h-11 rounded-md underline underline-offset-4 hover:text-muted-foreground"
              disabled={busy}
              onClick={() => void copySetup()}
            >
              Copy setup prompt
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || availability !== 'ready'}
              aria-label="Create Liven character"
              className="min-h-11 rounded-md underline underline-offset-4 hover:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
              onClick={() => void start('create')}
            >
              Create Liven character
            </button>
          )}
        </div>
      )}
      {managed && !active ? (
        <div className="space-y-2 text-xs text-muted-foreground">
          {(!embedded || copied || setupResource) && (
            <p>Paste into your agent’s trusted private chat, such as its Hermes conversation.</p>
          )}
          {copied ? <p role="status">Setup prompt copied.</p> : null}
          {copyFailed && setupResource ? (
            <p role="alert">Could not copy automatically. Select and copy the prompt below.</p>
          ) : null}
          {setupResource ? (
            <details open={copyFailed || undefined}>
              <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-4">
                View setup prompt
              </summary>
              <label className="sr-only" htmlFor={`liven-agent-prompt-${targetUserId}`}>
                Agent Liven setup prompt
              </label>
              <textarea
                id={`liven-agent-prompt-${targetUserId}`}
                readOnly
                value={setupPrompt}
                onFocus={(event) => event.currentTarget.select()}
                className="min-h-56 w-full rounded-xl border bg-transparent p-3 text-base"
              />
            </details>
          ) : null}
        </div>
      ) : null}
      {busy ? <p role="status">Connecting to Liven…</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </Container>
  )
}
