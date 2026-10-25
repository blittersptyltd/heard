'use client'

import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
import { groupRulesRequest, type GroupRules } from '@/lib/client/group-rules'

/** Rules are onboarding metadata, visible to anyone with the group link. */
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
  const [draft, setDraft] = useState<string | null>(null)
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
          setError('Could not load group rules. Retrying…')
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
  async function save(accept: boolean) {
    if (!rules) return
    setBusy(true)
    setError('')
    try {
      const next = await groupRulesRequest(
        heard,
        roomId,
        accept
          ? { action: 'accept', version: rules.version! }
          : { action: 'save', rules: draft ?? rules.rules },
      )
      setRules(next)
      setDraft(null)
      setCheckedVersion(null)
      onReady?.(next.accepted)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save rules.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      aria-label="Group rules"
      className="mt-4 space-y-3 border-t border-gray-300 pt-4 dark:border-gray-700"
    >
      <h2 className="font-medium">Group rules</h2>
      {!rules ? (
        <p>Loading rules…</p>
      ) : (
        <>
          <p className="whitespace-pre-wrap text-sm">{rules.rules || 'No rules set.'}</p>
          {!rules.accepted && (
            <>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setCheckedVersion(e.target.checked ? rules.version : null)}
                />
                I accept these group rules
              </label>
              <button
                type="button"
                disabled={!checked || busy}
                onClick={() => void save(true)}
                className="rounded-lg border px-4 py-2 disabled:opacity-50"
              >
                Accept rules
              </button>
            </>
          )}
          {rules.canEdit && (
            <details>
              <summary className="cursor-pointer text-sm underline">Edit group rules</summary>
              <label className="mt-3 block text-sm">
                Rules (optional)
                <textarea
                  aria-label="Rules (optional)"
                  value={draft ?? rules.rules}
                  onChange={(e) => setDraft(e.target.value)}
                  maxLength={5000}
                  className="mt-2 min-h-32 w-full rounded-lg border bg-transparent p-3"
                />
              </label>
              <p className="text-xs text-gray-500">
                Shown before joining to anyone with the group link. Changes require members to
                accept again before posting.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void save(false)}
                className="mt-2 rounded-lg border px-4 py-2 disabled:opacity-50"
              >
                Save rules
              </button>
            </details>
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
