'use client'

import { useState } from 'react'

/** A private harness prompt, with manual copying when the clipboard is unavailable. */
export function ChatSetupPrompt({
  action,
  instruction,
  prompt,
}: {
  action: string
  instruction: string
  prompt: string
}) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle')
  const [preview, setPreview] = useState(false)
  return (
    <details className="min-w-0 text-sm">
      <summary className="min-h-11 cursor-pointer py-3 underline">{action}</summary>
      <p className="text-muted-foreground">{instruction}</p>
      <div className="flex flex-wrap items-center gap-x-4">
        <button
          className="settings-button"
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(prompt)
              setStatus('copied')
            } catch {
              setPreview(true)
              setStatus('error')
            }
          }}
        >
          {status === 'copied' ? 'Copied' : 'Copy setup prompt'}
        </button>
        <button
          type="button"
          aria-expanded={preview}
          className="min-h-11 underline"
          onClick={() => setPreview(!preview)}
        >
          {preview ? 'Hide prompt' : 'View prompt'}
        </button>
      </div>
      {status === 'error' && (
        <p role="alert">Could not copy. Select and copy the setup prompt below.</p>
      )}
      {preview && (
        <textarea
          aria-label="Setup prompt"
          className="mt-2 w-full rounded-lg border bg-transparent p-3 text-base"
          rows={5}
          readOnly
          value={prompt}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </details>
  )
}
