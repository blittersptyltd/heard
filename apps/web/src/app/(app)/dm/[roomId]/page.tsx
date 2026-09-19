'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { loadOlder, roomMessages, watchRoom, type HeardMessage } from '@heard/core'
import { useHeard } from '@/lib/client/use-heard'

export default function DmPage() {
  const params = useParams<{ roomId: string }>()
  const roomId = decodeURIComponent(params.roomId)
  const { heard, error } = useHeard()
  const [messages, setMessages] = useState<HeardMessage[]>([])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!heard) return
    const room = heard.matrix.getRoom(roomId)
    if (!room) return
    const refresh = (): void => setMessages(roomMessages(room))
    refresh()
    const stop = watchRoom(heard.matrix, roomId, refresh)
    // Joining a room does not backfill its history; fetch what was said before we arrived.
    loadOlder(heard.matrix, room, 50)
      .then(refresh)
      .catch(() => undefined)
    return stop
  }, [heard, roomId])

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])

  const room = heard?.matrix.getRoom(roomId) ?? null
  const partner = room && heard ? heard.dmPartner(room) : null
  const title = partner ? (room?.getMember(partner)?.name ?? partner) : 'Conversation'
  const me = heard?.userId

  async function send(event: FormEvent): Promise<void> {
    event.preventDefault()
    const body = text.trim()
    if (!heard || !body) return
    setSending(true)
    try {
      await heard.sendText(roomId, body)
      setText('')
    } finally {
      setSending(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col p-6 lg:p-8">
      <header className="flex items-center gap-3 border-b border-gray-200 pb-4 dark:border-gray-800">
        <Link href="/home" className="-ml-2 text-sm text-gray-500">
          ← Home
        </Link>
        <h1 data-testid="dm-title" className="truncate text-lg font-semibold">
          {title}
        </h1>
      </header>
      {error ? <p className="mt-4 text-sm text-red-600">{error}</p> : null}
      <ol data-testid="messages" className="flex flex-1 flex-col justify-end gap-2 py-4">
        {messages.map((m) => (
          <li
            key={m.eventId}
            data-sender={m.sender === me ? 'me' : 'them'}
            className={`max-w-[80%] rounded-2xl px-4 py-2 text-base ${
              m.sender === me
                ? 'self-end bg-gray-900 text-white dark:bg-white dark:text-gray-900'
                : 'self-start bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-gray-100'
            }`}
          >
            {m.body}
          </li>
        ))}
        <div ref={bottom} />
      </ol>
      <form
        onSubmit={send}
        className="sticky bottom-0 flex gap-2 bg-white pt-2 pb-[env(safe-area-inset-bottom)] dark:bg-gray-950"
      >
        <input
          aria-label="Message"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Message"
          autoComplete="off"
          className="h-12 flex-1 rounded-full border border-gray-300 bg-white px-4 text-base dark:border-gray-700 dark:bg-gray-900"
        />
        <button
          type="submit"
          disabled={sending || !text.trim() || !heard}
          className="h-12 rounded-full bg-gray-900 px-5 text-base font-medium text-white disabled:opacity-60 dark:bg-white dark:text-gray-900"
        >
          Send
        </button>
      </form>
    </main>
  )
}
