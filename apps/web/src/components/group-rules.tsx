'use client'

import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
import { groupRulesRequest, type GroupRules } from '@/lib/client/group-rules'
import { SettingsSection } from '@/components/workspace-layout'

/**
 * Rules are onboarding metadata, visible to anyone with the community link. On the community card and the
 * join page they are read-only text (plus Accept when needed); admins edit them in Community settings.
 */
export function GroupRulesPanel({
  heard,
  roomId,
  onReady,
}: {
  heard: HeardClient
  roomId: string
  onReady?: (ready: boolean) => void
}) {
  const [rules, setRules] = useState<GroupRules | null>(null)
  const [checkedVersion, setCheckedVersion] = useState<string | null>(null)
  const checked = !!rules?.version && checkedVersion === rules.version
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    async function load() {
      try {
        const next = await groupRulesRequest(heard, roomId)
        if (!active) return
        setRules(next)
        setError('')
        onReady?.(next.accepted)
      } catch {
        if (active) {
          setError('Could not load community rules. Retrying…')
          onReady?.(false)
        }
      }
    }
    void load()
    const timer = setInterval(() => void load(), 15000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [heard, roomId, onReady])
  async function accept() {
    if (!rules?.version) return
    setBusy(true)
    setError('')
    try {
      const next = await groupRulesRequest(heard, roomId, {
        action: 'accept',
        version: rules.version,
      })
      setRules(next)
      setCheckedVersion(null)
      onReady?.(next.accepted)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not accept the rules.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      aria-label="Community rules"
      className="mt-4 space-y-3 border-t border-gray-300 pt-4 dark:border-gray-700"
    >
      <h2 className="font-medium">Community rules</h2>
      {!rules ? (
        <p>Loading rules…</p>
      ) : (
        <>
          <p data-testid="herd-rules-text" className="whitespace-pre-wrap text-sm">
            {rules.rules || 'No rules set.'}
          </p>
          {!rules.accepted && (
            <>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setCheckedVersion(e.target.checked ? rules.version : null)}
                />
                I accept these community rules
              </label>
              <button
                type="button"
                disabled={!checked || busy}
                onClick={() => void accept()}
                className="rounded-lg border px-4 py-2 disabled:opacity-50"
              >
                Accept rules
              </button>
            </>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  )
}

/** The rules editor in Community settings: what Edit community rules on the community card used to be. */
export function GroupRulesEditor({
  rules,
  onSave,
  busy = false,
  message = '',
}: {
  rules: string
  onSave(rules: string): void
  busy?: boolean
  message?: string
}) {
  // Remounted (keyed) when saved rules change, so the draft starts from them.
  const [draft, setDraft] = useState(rules)
  return (
    <div className="workspace-form space-y-3">
      <label className="block text-sm">
        Rules (optional)
        <textarea
          aria-label="Rules (optional)"
          data-testid="herd-rules-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={5000}
          className="mt-2 min-h-32 w-full rounded-lg border bg-transparent p-3"
        />
      </label>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Shown before joining to anyone with the community link. Changes require members to accept
        again before posting.
      </p>
      <button
        type="button"
        disabled={busy || draft === rules}
        onClick={() => onSave(draft)}
        className="heard-glass-action px-4 py-2 disabled:opacity-50"
      >
        Save rules
      </button>
      {message ? (
        <p role="status" className="text-sm">
          {message}
        </p>
      ) : null}
    </div>
  )
}

/** Community settings section for the community rules; shown only to people the server lets edit them. */
export function GroupRulesSettings({
  heard,
  roomId,
  id,
}: {
  heard: HeardClient
  roomId: string
  id?: string
}) {
  const [rules, setRules] = useState<GroupRules | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    let active = true
    groupRulesRequest(heard, roomId)
      .then((next) => active && setRules(next))
      .catch(() => active && setMessage('Could not load community rules.'))
    return () => {
      active = false
    }
  }, [heard, roomId])
  if (rules && !rules.canEdit) return null
  return (
    <SettingsSection
      id={id}
      title="Community rules"
      description="What members agree to before they join or post. Shown on the community card."
    >
      {rules ? (
        <GroupRulesEditor
          key={rules.rules}
          rules={rules.rules}
          busy={busy}
          message={message}
          onSave={async (next) => {
            setBusy(true)
            setMessage('')
            try {
              setRules(await groupRulesRequest(heard, roomId, { action: 'save', rules: next }))
              setMessage('Rules saved. Members accept them again before posting.')
            } catch (error) {
              setMessage(error instanceof Error ? error.message : 'Could not save rules.')
            } finally {
              setBusy(false)
            }
          }}
        />
      ) : (
        <p role="status">{message || 'Loading rules…'}</p>
      )}
    </SettingsSection>
  )
}
