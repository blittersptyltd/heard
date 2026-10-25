'use client'

import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
import { z } from 'zod'
import { aiListing } from '@/lib/server/ai-directory'

export function AiDmNotice({ heard, userId }: { heard: HeardClient; userId: string }) {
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
  return (
    <p className="shrink-0 py-2 text-sm text-gray-500" data-testid="ai-dm-notice">
      You’re chatting with an AI. Replies are optional.{' '}
      {units !== null ? `${units} ${units === 1 ? 'unit' : 'units'} per reply. ` : ''}Free during
      preview; no charge for sending a message.
    </p>
  )
}
