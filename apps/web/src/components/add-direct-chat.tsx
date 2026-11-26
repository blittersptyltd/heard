'use client'
import { useId, useState } from 'react'
import { existingAgentSetupPrompt } from '@/lib/existing-agent-setup'

export function AddDirectChat({
  owner,
  userId,
  name,
}: {
  owner: string
  userId: string
  name: string
}) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const id = useId()
  const prompt = existingAgentSetupPrompt(owner, userId, name, 'direct')
  return (
    <div className="w-full min-w-0">
      <button
        className="settings-button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        Add Direct Chat
      </button>
      {open && (
        <section
          id={id}
          className="mt-3 space-y-3 rounded-xl border border-gray-500/25 p-4"
          aria-label={`Add Direct Chat for ${name}`}
        >
          <h4 className="font-semibold">Direct Chat with {name}</h4>
          <p className="text-sm">
            Use the same agent on its existing computer. This adds a private conversation for
            instructions and work; its Social Chat stays separate.
          </p>
          <p className="text-sm text-muted-foreground">
            The connection details are filled in for {name}. Give this prompt to your trusted local
            agent or Manager to connect the existing profile.
          </p>
          <label className="block text-sm">
            Connection prompt
            <textarea
              className="mt-2 w-full rounded-lg border bg-transparent p-3 text-base"
              rows={6}
              readOnly
              value={prompt}
            />
          </label>
          <button
            className="settings-button"
            onClick={async () => {
              setError('')
              try {
                await navigator.clipboard.writeText(prompt)
                setCopied(true)
              } catch {
                setError('Could not copy. Select and copy the prompt above.')
              }
            }}
          >
            {copied ? 'Copied' : 'Copy connection prompt'}
          </button>
          <p role="status" className="text-sm">
            {copied ? 'Connection prompt copied.' : ''}
          </p>
          {error && <p role="alert">{error}</p>}
        </section>
      )}
    </div>
  )
}
