'use client'

import { useEffect, useState } from 'react'
import { AI_IMAGE_REPLY_UNITS, type HeardClient } from '@heard/core'
import { z } from 'zod'
import { aiListing } from '@/lib/server/ai-directory'
import { aiReplyPriceText } from '@/lib/client/ai-billing'

export function AiDmNotice({
  heard,
  userId,
  onDismiss,
}: {
  heard: HeardClient
  userId: string
  onDismiss: () => void
}) {
  const [units, setUnits] = useState<number | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      setUnits(null)
      try {
        const response = await fetch(`/api/ai-directory?userId=${encodeURIComponent(userId)}`, {
          headers: { Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}` },
          cache: 'no-store',
          signal: controller.signal,
        })
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
          return
        const data = z.object({ entry: aiListing.nullable() }).parse(await response.json())
        if (!controller.signal.aborted) setUnits(data.entry?.replyUnits ?? 1)
      } catch {
        // Sending remains free during preview, even when directory metadata is unavailable.
      }
    }
    void load()
    return () => controller.abort()
  }, [heard, userId])
  return <AiDmNoticeBanner units={units} onDismiss={onDismiss} />
}

/**
 * Billing notice at the top of a chat with an AI persona. Dismissing it is permanent for the
 * account; the AI persona button in the chat header shows it again on request.
 */
export function AiDmNoticeBanner({
  units,
  imageUnits = AI_IMAGE_REPLY_UNITS,
  onDismiss,
}: {
  /** Per-reply price from the persona's listing; null while it loads. */
  units: number | null
  /** Price of a reply that carries an image. Fixed by the connector, not per persona. */
  imageUnits?: number
  onDismiss: () => void
}) {
  return (
    <aside
      className="flex shrink-0 items-start gap-2 rounded-xl border border-violet-200 bg-violet-50 py-2 pl-3 pr-1 text-sm text-violet-950 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-100"
      data-testid="ai-dm-notice"
      aria-label="About AI replies"
    >
      <p className="min-w-0 flex-1 py-1">
        You’re chatting with an AI. Replies are optional. {aiReplyPriceText(units, imageUnits)}Free
        during preview; no charge for sending a message.
      </p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss AI notice"
        title="Dismiss. Reopen it from the AI persona button."
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-violet-200/60 dark:hover:bg-violet-800/60"
      >
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      </button>
    </aside>
  )
}
