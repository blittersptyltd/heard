'use client'
import { useEffect, useState } from 'react'
import {
  hermesLive,
  watchRoom,
  type HeardClient,
  type HeardMessage,
  type HermesLive,
} from '@heard/core'
import { useControlChannel } from './management-activity'
import { MessageMarkdown } from './message-markdown'

export function useHermesLive(heard: HeardClient, roomId: string | null) {
  const channel = useControlChannel(heard, roomId)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!channel) return
    const refresh = () => setNow(Date.now())
    const stop = watchRoom(heard.matrix, channel.roomId, refresh)
    return stop
  }, [heard, channel])
  const room = roomId ? heard.matrix.getRoom(roomId) : null
  const live = room && channel ? hermesLive(room, channel, now) : null
  const active = !!live
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return live
}

// Hermes streams local image directives. The connector replaces them with attachments
// in the saved transcript. Never render a partial path while the stream is arriving.
export function hermesCaption(text: string, replacement = '') {
  if (!text.includes('MEDIA:') && !text.includes('@image:')) return text
  const clean = text
    .replace(/^[ \t]*(?:MEDIA:|@image:)[ \t]*["'`]?\/[^\r\n]*/gm, replacement)
    .replace(/!?\[([^\]\n]*)\]\((?:MEDIA:|@image:)[ \t]*["'`]?\/[^)\n]*(?:\)|$)/gm, '$1')
    .replace(/\((?:MEDIA:|@image:)[ \t]*["'`]?\/[^)\n]*(?:\)|$)/gm, replacement)
  return clean === text ? text : clean.trim()
}

export function visibleHermesReply(
  stream: HermesLive | null,
  messages: readonly HeardMessage[],
  me: string,
): (HermesLive & { photo?: HeardMessage }) | null {
  if (!stream?.text) return stream
  const text = hermesCaption(stream.text)
  const media = text !== stream.text
  const caption = text.replace(/\s+/g, ' ').trim()
  // Hermes can keep publishing its last completed preview until the next reply
  // starts. A queued owner message must not bring that preview back. Active
  // streams still stop at the latest prompt, even when captions repeat.
  let end = messages.length - 1
  if (!stream.active && stream.phase === 'saving') {
    while (end >= 0 && messages[end]?.sender === me) end--
  }
  for (let i = end; i >= 0; i--) {
    const message = messages[i]!
    if (message.sender === me) break
    if (!message.hermesMirror) continue
    // The connector can deliver the encrypted photo before the first caption
    // token. Bind only to the current turn's provisional row, never a saved photo.
    if (
      i === end &&
      message.hermesPhotoPreviewSession === stream.session &&
      (stream.phase === 'replying' || (stream.phase === 'saving' && media))
    ) {
      return text ? { ...stream, text, photo: message } : null
    }
    const body = hermesCaption(message.body)
    if (media && !message.image && !message.images?.length && body === message.body) continue
    const saved = body.replace(/\s+/g, ' ').trim()
    // Hermes caps the stream at 16,000 characters, even for longer saved replies.
    const truncated = stream.text.length === 16000 && caption && saved.startsWith(caption)
    if (saved === caption || truncated) {
      if (!stream.active || stream.phase === 'saving') return null
      return { ...stream, text: '' }
    }
    if (stream.active) break
  }
  return { ...stream, text }
}

/** The streaming text is provisional; committed transcript rows replace it. */
export function HermesLiveReply({ live }: { live: Pick<HermesLive, 'text' | 'phase'> }) {
  const label = {
    working: null,
    replying: null,
    tool: null,
    approval: 'Waiting for approval',
    input: 'Waiting for your answer',
    saving: 'Saving reply…',
  }[live.phase]
  return (
    <div data-testid="hermes-live-reply">
      {live.text ? <MessageMarkdown text={live.text} /> : null}
      {label ? (
        <div role="status" className="mt-1 text-xs text-muted-foreground">
          {label}
        </div>
      ) : null}
    </div>
  )
}
