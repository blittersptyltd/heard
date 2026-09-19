'use client'

import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

export function ShareLink({ url }: { url: string }) {
  const [svg, setSvg] = useState<string>('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    QRCode.toString(url, { type: 'svg', margin: 1 })
      .then(setSvg)
      .catch(() => setSvg(''))
  }, [url])
  async function share(): Promise<void> {
    try {
      if (navigator.share) await navigator.share({ title: 'Connect with me on heard', url })
      else {
        await navigator.clipboard.writeText(url)
        setCopied(true)
      }
    } catch {
      // cancelled
    }
  }
  return (
    <div className="flex items-center gap-4 rounded-lg border border-gray-200 p-4 dark:border-gray-800">
      <div
        className="h-20 w-20 shrink-0 overflow-hidden rounded bg-white p-1 [&>svg]:h-full [&>svg]:w-full"
        dangerouslySetInnerHTML={{ __html: svg }}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">Your link</p>
        <p
          data-testid="share-link"
          className="truncate font-mono text-xs text-gray-500 dark:text-gray-400"
        >
          {url}
        </p>
        <button type="button" onClick={share} className="mt-2 text-sm underline">
          {copied ? 'Copied' : 'Share'}
        </button>
      </div>
    </div>
  )
}
