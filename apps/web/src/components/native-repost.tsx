'use client'
import { DisclosureFields, useRules } from '@/components/publication-origin'
import { PageOptionsMenu } from './page-options-menu'
import { CreatePostDialog } from './create-post-dialog'
import { PostWarningFields } from './post-disclosure'
import { postWarnings, type PostWarnings } from '@/lib/post-metadata'
import { EmojiPicker } from './emoji-picker'
import { QuotedPost } from './quoted-post'
import { PostIcon } from './post-icon'
import { useEffect, useRef, useState } from 'react'
import { MAX_POST_LENGTH, type HeardClient } from '@heard/core'

export function NativeRepost({
  heard,
  objectUrl,
  count,
  canQuote,
}: {
  heard: HeardClient
  objectUrl: string
  count: number
  canQuote: boolean
}) {
  const parts = new URL(objectUrl).pathname.split('/')
  const target = decodeURIComponent(parts[2]!)
  const event = decodeURIComponent(parts.at(-1)!)
  const [active, setActive] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [compose, setCompose] = useState(false)
  const [draft, setDraft] = useState('')
  const [warnings, setWarnings] = useState<PostWarnings>({})
  const editor = useRef<HTMLTextAreaElement>(null)
  const policy = useRules()
  const [quoteError, setQuoteError] = useState('')
  const transaction = useRef<{ key: string; id: string } | null>(null)
  const sending = useRef(false)
  async function publish() {
    const body = draft.trim()
    if (!body || sending.current) return
    if (policy.declaration && !warnings.disclosure?.declared) {
      setQuoteError('Confirm the AI declaration before posting.')
      return
    }
    sending.current = true
    setBusy(true)
    setQuoteError('')
    const content = { body, ...postWarnings(warnings) }
    const key = JSON.stringify(content)
    if (transaction.current?.key !== key) transaction.current = { key, id: crypto.randomUUID() }
    try {
      const res = await fetch('/api/activitypub/quotes', {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + heard.matrix.getAccessToken(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...content,
          transaction: transaction.current.id,
          original: { actor: target, event },
        }),
      })
      if (!res.ok) {
        setQuoteError(
          res.status === 404
            ? 'This post is no longer available to quote.'
            : res.status === 403
              ? 'Turn on your public profile to publish a quote.'
              : 'Could not publish your quote. Try again.',
        )
        return
      }
      transaction.current = null
      setCompose(false)
      setDraft('')
      setWarnings({})
      setMessage('Quote posted.')
    } catch {
      setQuoteError('Could not confirm your quote. Try again.')
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      const res = await fetch('/api/activitypub/reposts?event=' + encodeURIComponent(event), {
        headers: { Authorization: 'Bearer ' + heard.matrix.getAccessToken() },
        signal: controller.signal,
      })
      if (!res.ok) throw Error()
      const state = await res.json()
      if (!controller.signal.aborted) {
        setActive(state.active)
        setMessage('')
      }
    }
    void load().catch(() => {
      if (!controller.signal.aborted) setMessage('Could not load repost.')
    })
    return () => controller.abort()
  }, [heard, event, retry])
  async function toggle() {
    if (active === null) {
      setRetry(retry + 1)
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const res = await fetch('/api/activitypub/reposts', {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + heard.matrix.getAccessToken(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ target, event, active: !active }),
      })
      if (!res.ok) {
        setMessage(
          res.status === 403
            ? 'A public profile is required to repost to your followers.'
            : 'Could not update repost. Try again.',
        )
        return
      }
      setActive(!active)
      window.dispatchEvent(new CustomEvent('heard:federated-discussion-updated', { detail: event }))
      window.dispatchEvent(new Event('heard:reposts-updated'))
    } catch {
      setMessage('Could not confirm repost. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <PageOptionsMenu
        label={active ? 'Undo repost' : 'Repost'}
        pressed={active === true}
        disabled={busy || (active === null && !message)}
        triggerContent={
          <>
            <PostIcon name="repost" />
            <span>{count}</span>
          </>
        }
        triggerClassName="pointer-events-auto inline-flex min-h-11 min-w-11 items-center justify-center gap-1 text-sm"
        options={[
          { id: 'repost', label: active ? 'Undo repost' : 'Repost', onSelect: toggle },
          {
            id: 'quote',
            label: 'Quote post',
            disabled: !canQuote,
            description: canQuote ? undefined : 'Only the author can quote this post.',
            onSelect: () => {
              setQuoteError('')
              setCompose(true)
            },
          },
        ]}
      />
      {compose && (
        <CreatePostDialog
          title="Quote post"
          context="Everyone"
          hideTrigger
          openRequested
          closeDisabled={busy}
          onRequestClose={() => setCompose(false)}
          className="quote-dialog"
        >
          {() => (
            <form
              className="pointer-events-auto"
              onSubmit={(e) => {
                e.preventDefault()
                void publish()
              }}
            >
              <div className="relative">
                <textarea
                  ref={editor}
                  aria-label="Your comment"
                  placeholder="Add your comment"
                  maxLength={MAX_POST_LENGTH}
                  rows={3}
                  className="block w-full resize-y rounded-lg border border-current/20 p-3 pr-12 text-base"
                  value={draft}
                  disabled={busy}
                  onChange={(e) => setDraft(e.target.value)}
                />
                <EmojiPicker
                  target={editor}
                  value={draft}
                  onChange={setDraft}
                  maxLength={MAX_POST_LENGTH}
                  disabled={busy}
                  placement="below"
                  className="!absolute top-0 right-0"
                />
              </div>
              <DisclosureFields
                value={warnings.disclosure}
                required={policy.declaration}
                blocked={policy.generated === 'block'}
                disabled={busy}
                onChange={(disclosure) => setWarnings({ ...warnings, disclosure })}
              />
              <PostWarningFields value={warnings} onChange={setWarnings} disabled={busy} />
              <QuotedPost original={{ actor: target, event }} writer={heard.userId} />
              {quoteError && <p role="alert">{quoteError}</p>}
              <button
                type="submit"
                disabled={busy || !draft.trim() || !canQuote}
                className="min-h-11 rounded-full border px-4"
              >
                {busy ? 'Posting…' : 'Post quote'}
              </button>
            </form>
          )}
        </CreatePostDialog>
      )}
      {message && <span role="status">{message}</span>}
    </>
  )
}
