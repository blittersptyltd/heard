'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  loadOlder,
  roomMessages,
  watchRoom,
  type HeardClient,
  type HeardMessage,
} from '@heard/core'

/** Message list plus composer for any encrypted room. DMs and groups share it. */
export function RoomChat({ heard, roomId }: { heard: HeardClient; roomId: string }) {
  const [messages, setMessages] = useState<HeardMessage[]>([])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const bottom = useRef<HTMLDivElement>(null)
  const me = heard.userId
  const room = heard.matrix.getRoom(roomId)

  useEffect(() => {
    const target = heard.matrix.getRoom(roomId)
    if (!target) return
    const refresh = (): void => setMessages(roomMessages(target))
    refresh()
    const stop = watchRoom(heard.matrix, roomId, refresh)
    // Joining a room does not backfill its history; fetch what was said before we arrived.
    loadOlder(heard.matrix, target, 50)
      .then(refresh)
      .catch(() => undefined)
    return stop
  }, [heard, roomId])

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])

  async function send(event: FormEvent): Promise<void> {
    event.preventDefault()
    const body = text.trim()
    if (!body) return
    setSending(true)
    try {
      await heard.sendText(roomId, body)
      setText('')
    } finally {
      setSending(false)
    }
  }

  const showSender = (room?.getJoinedMemberCount() ?? 0) > 2

  return (
    <>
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
            {showSender && m.sender !== me ? (
              <span className="block text-xs text-gray-500 dark:text-gray-400">
                {room?.getMember(m.sender)?.name ?? m.sender}
              </span>
            ) : null}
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
          disabled={sending || !text.trim()}
          className="h-12 rounded-full bg-gray-900 px-5 text-base font-medium text-white disabled:opacity-60 dark:bg-white dark:text-gray-900"
        >
          Send
        </button>
      </form>
    </>
  )
}
