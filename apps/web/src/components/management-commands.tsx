'use client'

import { useEffect, useState } from 'react'
import { useControlChannel } from './management-activity'
import {
  managementControls,
  watchRoom,
  type HeardClient,
  type ManagementControls,
} from '@heard/core'

export function useManagementControls(heard: HeardClient, roomId: string | null) {
  const channel = useControlChannel(heard, roomId)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!roomId) return
    const refresh = () => setNow(Date.now())
    const stop = watchRoom(heard.matrix, roomId, refresh)
    const timer = setInterval(refresh, 1000)
    return () => {
      stop()
      clearInterval(timer)
    }
  }, [heard, roomId])
  const room = roomId ? heard.matrix.getRoom(roomId) : null
  return room ? managementControls(room, heard.userId, now, channel) : null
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
                        await onRespond({ id: prompt.id, generation: prompt.generation, choice })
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
