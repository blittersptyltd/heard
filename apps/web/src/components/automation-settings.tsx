'use client'
import { useState } from 'react'
import { policyInput, type Policy } from '@/lib/automation'
const row = 'flex min-h-11 items-center gap-3'
const input =
  'mt-2 block min-h-11 w-full rounded-xl border border-current/25 bg-background p-3 text-base'
const hint = 'text-sm text-muted-foreground'
export function AutomationSettings({
  policy,
  busy,
  save,
}: {
  policy: Policy
  busy: boolean
  save: (input: unknown) => Promise<boolean>
}) {
  const [settings, set] = useState(policy)
  const [list, setList] = useState(policy.approved.join('\n'))
  const [restart, setRestart] = useState(false)
  const [problem, setProblem] = useState('')
  const stopping = settings.automation === 'off'
  const disabling = stopping && policy.automation !== 'off'
  return (
    <form
      className="max-w-2xl space-y-5 text-sm"
      onSubmit={async (e) => {
        e.preventDefault()
        const candidate = policyInput.safeParse({
          ...settings,
          approved: list.split(/\s+/).filter(Boolean),
        })
        if (!candidate.success) {
          setProblem('Enter one full service ID per line, up to 80 services.')
          return
        }
        setProblem('')
        await save({ settings: candidate.data, restart: !stopping && restart })
      }}
    >
      <fieldset className="space-y-4 rounded-2xl border border-current/15 p-5" disabled={busy}>
        <legend className="px-1 text-lg font-semibold">Posts and media</legend>
        <label className="block font-medium">
          AI-generated work
          <select
            className={input}
            value={settings.generated}
            onChange={(e) => set({ ...settings, generated: e.target.value as Policy['generated'] })}
          >
            <option value="label">Allow with labels</option>
            <option value="block">Block known AI-generated work</option>
          </select>
        </label>
        <label className={row}>
          <input
            type="checkbox"
            checked={settings.declaration}
            onChange={(e) => set({ ...settings, declaration: e.target.checked })}
          />
          Require authors to declare how they made each post
        </label>
        <p className={hint}>
          Authors can disclose text and individual media. Heard can’t tell how pasted text was
          written. Missing labels don’t prove human authorship.
        </p>
        <label className={row}>
          <input
            type="checkbox"
            checked={settings.features}
            onChange={(e) => set({ ...settings, features: e.target.checked })}
          />
          Offer built-in AI features to members who choose them
        </label>
      </fieldset>
      <fieldset className="space-y-4 rounded-2xl border border-current/15 p-5" disabled={busy}>
        <legend className="px-1 text-lg font-semibold">Automated posting and replies</legend>
        <label className="block font-medium">
          Who can automate posts?
          <select
            className={input}
            value={settings.automation}
            onChange={(e) => {
              set({ ...settings, automation: e.target.value as Policy['automation'] })
              setRestart(false)
            }}
          >
            <option value="off">Off, including scheduled posts</option>
            <option value="approved">Approved services only</option>
          </select>
        </label>
        {!stopping && (
          <label className="block">
            Approved service IDs
            <textarea
              className={input}
              rows={3}
              placeholder="@weather:example.org"
              value={list}
              onChange={(e) => setList(e.target.value)}
              spellCheck={false}
              autoCapitalize="none"
            />
          </label>
        )}
        <p className={hint}>
          Heard labels automated posts. Approval never overrides the rule for generated work. People
          can still post by hand using another app or a screen reader.
        </p>
        {stopping ? (
          <p role="status" className="rounded-xl bg-current/5 p-3">
            {disabling
              ? 'Saving will stop active services and pause queued posts and replies.'
              : 'Services and queued posts are paused.'}{' '}
            Existing posts stay intact. To resume, enable approved services and choose restart.
          </p>
        ) : policy.paused ? (
          <label className={row}>
            <input
              type="checkbox"
              checked={restart}
              onChange={(e) => setRestart(e.target.checked)}
            />
            Restart approved services and allow paused jobs to run. Leave unchecked to keep them
            paused.
          </label>
        ) : (
          <p className={hint}>
            Removing a service stops its next post or reply. Check the list before saving.
          </p>
        )}
      </fieldset>
      <section className="space-y-2">
        <h2 className="font-semibold">Posts from other servers</h2>
        <p className={hint}>
          Show posts with missing origin information immediately as unclassified. Only a report
          opens a review. The post stays visible until a moderator acts.
        </p>
      </section>
      {problem && <p role="alert">{problem}</p>}
      <button
        className="min-h-11 rounded-full bg-foreground px-5 text-background disabled:opacity-50"
        disabled={busy}
      >
        {busy ? 'Saving…' : 'Save settings'}
      </button>
    </form>
  )
}
