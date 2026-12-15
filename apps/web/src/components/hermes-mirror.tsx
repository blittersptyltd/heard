'use client'
import { useEffect, useState } from 'react'
import { hermesLive, watchRoom, type HeardClient, type HermesLive } from '@heard/core'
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
