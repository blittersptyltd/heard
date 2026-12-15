'use client'

import { useEffect, useState } from 'react'
import { useAgentPresence } from '@/lib/client/use-agent-presence'
import { useControlChannel } from './management-activity'
import {
  managementAgentOnline,
  managementControls,
  startManagementSession,
  watchRoom,
  type HeardClient,
  type ManagementControls,
} from '@heard/core'

function useManagementRoom(heard: HeardClient, roomId: string | null, presence = false) {
  const channel = useControlChannel(heard, roomId)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!roomId) return
    const refresh = () => setNow(Date.now())
    const stop = watchRoom(heard.matrix, roomId, refresh)
    const stopChannel = channel ? watchRoom(heard.matrix, channel.roomId, refresh) : undefined
    refresh()
    return () => {
      stop()
      stopChannel?.()
    }
  }, [heard, roomId, channel])
  const room = roomId ? heard.matrix.getRoom(roomId) : null
  // Presence and expiring controls need a clock. An empty command menu does not.
  const controls = !presence && room ? managementControls(room, heard.userId, now, channel) : null
  const ticking = !!roomId && (presence || !!controls)
  useEffect(() => {
    if (!ticking) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [ticking])
  return { room, channel, now, controls }
}

export function useManagementControls(heard: HeardClient, roomId: string | null) {
  return useManagementRoom(heard, roomId).controls
}

const connectionBadges = {
  online: { label: 'Online', dot: 'bg-emerald-500' },
  offline: { label: 'Offline', dot: 'bg-red-500' },
  unknown: { label: 'Status unavailable', dot: 'bg-current' },
}

export function ManagementConnectionBadge({
  status,
  direct = false,
  list = false,
}: {
  status: keyof typeof connectionBadges
  direct?: boolean
  list?: boolean
}) {
  const { label, dot } = connectionBadges[status]
  const showChatColor = status === 'online' || (list && status === 'unknown')
  const color = showChatColor ? (direct ? 'bg-white shadow-sm' : 'bg-emerald-500') : dot
  return (
    <span
      role="status"
      aria-label={`Agent connection: ${label}`}
      data-testid="agent-connection"
      className="ml-1 inline-flex shrink-0 items-center gap-1.5 text-xs font-normal text-muted-foreground"
    >
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${color}`} />
      {label}
    </span>
  )
}

export function SocialConnection({
  heard,
  userId,
  list = false,
}: {
  heard: HeardClient
  userId: string
  list?: boolean
}) {
  return <ManagementConnectionBadge status={useAgentPresence(heard, userId)} list={list} />
}

export function ManagementConnection({
  heard,
  roomId,
  direct = false,
  list = false,
}: {
  heard: HeardClient
  roomId: string
  direct?: boolean
  list?: boolean
}) {
  const { room, channel, now } = useManagementRoom(heard, roomId, true)
  const sync = heard.matrix.getSyncState()
  const synced = sync === 'SYNCING' || sync === 'PREPARED'
  return (
    <ManagementConnectionBadge
      direct={direct}
      list={list}
      status={
        !synced || !room
          ? 'unknown'
          : managementAgentOnline(room, heard.userId, now, channel)
            ? 'online'
            : 'offline'
      }
    />
  )
}

export function CommandPicker({
  text,
  controls,
  onSelect,
}: {
  text: string
  controls: ManagementControls | null
  onSelect: (value: string) => void
}) {
  if (!/^\/[a-zA-Z0-9_-]*$/.test(text)) return null
  const matches =
    controls?.commands.filter((c) => c.name.startsWith(text.slice(1))).slice(0, 12) ?? []
  return (
    <div
      className="col-span-full max-h-48 overflow-y-auto rounded-2xl border border-border bg-background p-2"
      aria-label="Agent commands"
      role="region"
    >
      {matches.length ? (
        matches.map((command) => (
          <button
            type="button"
            key={command.name}
            className="block min-h-11 w-full rounded-xl px-3 py-2 text-left hover:bg-muted"
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              onSelect(`/${command.name} `)
              event.currentTarget.closest('form')?.querySelector('textarea')?.focus()
            }}
          >
            <span className="font-medium">/{command.name}</span>{' '}
            <span className="text-sm text-muted-foreground">{command.description}</span>
          </button>
        ))
      ) : (
        <p className="px-3 py-2 text-sm text-muted-foreground">
          {controls ? 'No matching commands' : 'Waiting for agent commands…'}
        </p>
      )}
    </div>
  )
}

export function CommandApprovals({
  controls,
  onRespond,
}: {
  controls: ManagementControls | null
  onRespond: (response: {
    id: string
    generation: number
    choice: 'once' | 'deny'
    sessionId?: string
  }) => Promise<void>
}) {
  const [sent, setSent] = useState<string[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  if (!controls?.approvals.length) return null
  return (
    <section aria-label="Agent approvals" className="space-y-2 px-3 py-2">
      {controls.approvals.map((prompt) => {
        const key = `${prompt.generation}:${prompt.id}`
        return (
          <div key={key} className="rounded-2xl border border-border bg-muted/40 p-3">
            <p className="whitespace-pre-wrap break-words text-sm">{prompt.description}</p>
            {sent.includes(key) ? (
              <p role="status" className="text-sm">
                Response sent · waiting for Hermes
              </p>
            ) : (
              <div className="mt-2 flex gap-2">
                {prompt.choices.map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    disabled={busy !== null}
                    className="heard-glass-action min-h-11 px-4"
                    onClick={async () => {
                      setBusy(key)
                      setError('')
                      try {
                        await onRespond({
                          id: prompt.id,
                          generation: prompt.generation,
                          choice,
                          sessionId: controls.session?.id,
                        })
                        setSent((current) => [...current, key])
                      } catch {
                        setError('Could not send your response. Try again.')
                      } finally {
                        setBusy(null)
                      }
                    }}
                  >
                    {choice === 'once' ? 'Approve once' : 'Decline'}
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      })}
      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      ) : null}
    </section>
  )
}

export function AgentSessionSettings({ heard, roomId }: { heard: HeardClient; roomId: string }) {
  const controls = useManagementControls(heard, roomId)
  return (
    <AgentSessionCard
      key={roomId}
      session={controls?.session}
      onStart={async (id, summary) => {
        return startManagementSession(heard.matrix, roomId, id, summary)
      }}
    />
  )
}

export function AgentSessionCard({
  session,
  onStart,
}: {
  session: ManagementControls['session']
  onStart: (id: string, summary: string) => Promise<string | void>
}) {
  const [editing, setEditing] = useState(false)
  const [pending, setPending] = useState<{ sessionId: string; requestId?: string } | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const reset =
    pending?.requestId && session?.reset?.requestId === pending.requestId
      ? session.reset
      : undefined
  const settled = Boolean(reset)
  const complete = reset ? reset.status === 'completed' : settled
  if (!session && !pending) return null
  return (
    <section
      className="mt-5 min-w-0 space-y-2 border-t border-border pt-2"
      aria-label="Hermes session"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">Conversation context</h3>
        {!editing ? (
          <button
            type="button"
            className="inline-flex min-h-11 shrink-0 items-center rounded-md text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground disabled:opacity-50"
            disabled={
              !session?.canStartFresh ||
              session.resetMode !== 'in_place' ||
              Boolean(pending && !settled)
            }
            onClick={() => {
              setEditing(true)
              setPending(null)
              setError('')
            }}
          >
            Reset
          </button>
        ) : null}
      </div>
      {session ? (
        <>
          <p className="break-all text-xs text-muted-foreground">Session: {session.id}</p>
          {session.context ? (
            <div className="space-y-1 text-xs text-muted-foreground">
              <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
                <span>Last reported context</span>
                <span>
                  {Math.round((session.context.used / session.context.limit) * 100)}% full
                </span>
              </div>
              <div
                role="meter"
                aria-label="Context window usage"
                aria-valuemin={0}
                aria-valuemax={session.context.limit}
                aria-valuenow={Math.min(session.context.used, session.context.limit)}
                aria-valuetext={`${session.context.used.toLocaleString()} of ${session.context.limit.toLocaleString()} tokens`}
                className="h-1 overflow-hidden rounded-full bg-gray-500/15"
              >
                <div
                  className="h-full rounded-full bg-current"
                  style={{
                    width: `${Math.min(100, (session.context.used / session.context.limit) * 100)}%`,
                  }}
                />
              </div>
              <p>
                {session.context.used.toLocaleString()} / {session.context.limit.toLocaleString()}{' '}
                tokens
              </p>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Context usage not reported</p>
          )}
          {session.model ? (
            <p className="text-xs text-muted-foreground">Session default model: {session.model}</p>
          ) : null}
        </>
      ) : null}
      {session && session.resetMode !== 'in_place' ? (
        <p className="text-xs text-muted-foreground">
          Update this Hermes connector to reset context safely.
        </p>
      ) : null}
      {pending ? (
        <p role="status" className="text-sm">
          {complete
            ? 'Context reset. Your chat history is unchanged.'
            : settled
              ? 'Hermes could not confirm the reset. Check the reply in this chat before retrying.'
              : 'Waiting for Hermes to reset context after pending work. Check the conversation for any delivery error.'}
        </p>
      ) : null}
      {editing ? (
        <form
          className="space-y-3"
          onSubmit={async (event) => {
            event.preventDefault()
            if (!session || session.resetMode !== 'in_place' || sending) return
            setSending(true)
            setError('')
            try {
              const requestId = await onStart(session.id, '')
              setPending({ sessionId: session.id, ...(requestId ? { requestId } : {}) })
              setEditing(false)
            } catch {
              setError('Could not reset context. Check the connection and try again.')
            } finally {
              setSending(false)
            }
          }}
        >
          <p className="text-sm">
            Refresh Hermes’s working context and summarize older conversation history in the same
            Bot Chat. Your current profile instructions are reloaded for the next turn. Your Heard
            history stays unchanged.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className="heard-glass-action min-h-11 px-4"
              disabled={sending || !session?.canStartFresh}
            >
              {sending ? 'Requesting…' : 'Confirm reset context'}
            </button>
            <button
              type="button"
              className="min-h-11 px-4"
              disabled={sending}
              onClick={() => setEditing(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      ) : null}
    </section>
  )
}

export function CommandQuestions({
  controls,
  onRespond,
}: {
  controls: ManagementControls | null
  onRespond: (response: {
    sessionId: string
    id: string
    generation: number
    answer: string
  }) => Promise<void>
}) {
  if (!controls?.session || !controls.questions?.length) return null
  return (
    <section aria-label="Agent questions" className="space-y-3 px-3 py-2">
      {controls.questions.map((prompt) => (
        <QuestionCard
          key={`${controls.session!.id}:${prompt.generation}:${prompt.id}`}
          prompt={prompt}
          sessionId={controls.session!.id}
          onRespond={onRespond}
        />
      ))}
    </section>
  )
}

function QuestionCard({
  prompt,
  sessionId,
  onRespond,
}: {
  prompt: NonNullable<ManagementControls['questions']>[number]
  sessionId: string
  onRespond: (response: {
    sessionId: string
    id: string
    generation: number
    answer: string
  }) => Promise<void>
}) {
  const [selected, setSelected] = useState<number[]>([])
  const [custom, setCustom] = useState(false)
  const [text, setText] = useState('')
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [error, setError] = useState('')
  const answer =
    custom || !prompt.choices.length
      ? text.trim()
      : selected.length
        ? prompt.multiSelect
          ? JSON.stringify(selected.map((i) => prompt.choices[i]))
          : prompt.choices[selected[0]!]!
        : ''
  async function submit(value: string) {
    if (status !== 'idle') return
    setStatus('sending')
    setError('')
    try {
      await onRespond({ sessionId, id: prompt.id, generation: prompt.generation, answer: value })
      setStatus('sent')
    } catch {
      setStatus('idle')
      setError(
        'Could not send your answer. The question may have changed; check the current request.',
      )
    }
  }
  return (
    <div className="rounded-2xl border border-border bg-muted/40 p-3">
      <fieldset disabled={status !== 'idle'} className="min-w-0 space-y-2">
        <legend className="mb-3 whitespace-pre-wrap break-words text-sm font-medium">
          {prompt.question}
        </legend>
        {prompt.multiSelect && prompt.choices.length > 0 && (
          <p className="text-xs text-muted-foreground">Select all that apply</p>
        )}
        {prompt.choices.map((choice, index) => (
          <label
            key={index}
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border p-3 text-sm"
          >
            <input
              className="mt-1 shrink-0"
              type={prompt.multiSelect ? 'checkbox' : 'radio'}
              name={`question-${prompt.id}`}
              checked={!custom && selected.includes(index)}
              onChange={() => {
                setCustom(false)
                setSelected((current) =>
                  prompt.multiSelect
                    ? current.includes(index)
                      ? current.filter((i) => i !== index)
                      : [...current, index].sort((a, b) => a - b)
                    : [index],
                )
              }}
            />
            <span className="min-w-0 whitespace-pre-wrap break-words">{choice}</span>
          </label>
        ))}
        {prompt.choices.length > 0 && (
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="radio"
              name={`question-${prompt.id}`}
              checked={custom}
              onChange={() => {
                setCustom(true)
                setSelected([])
              }}
            />
            Other
          </label>
        )}
        {(custom || !prompt.choices.length) && (
          <label className="block text-sm">
            Your answer
            <textarea
              className="mt-2 block min-h-24 w-full rounded-xl border border-border bg-background p-3 text-base"
              maxLength={16000}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
        )}
        {status === 'sent' ? (
          <p role="status" className="text-sm">
            Response sent · waiting for Hermes
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="heard-glass-action min-h-11 px-4"
              disabled={!answer || answer.length > 16000 || status !== 'idle'}
              onClick={() => void submit(answer)}
            >
              {status === 'sending' ? 'Sending…' : 'Confirm'}
            </button>
            <button
              type="button"
              className="min-h-11 px-4 text-sm underline"
              onClick={() => void submit('')}
            >
              Skip question
            </button>
          </div>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  )
}
