'use client'
import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { blockUser, blockedByNotices, isBlockedBy, type HeardClient } from '@heard/core'
import { blockFromFeeds, feedBlocks } from '@/lib/client/filter-as'
import { reportReason } from '@/lib/automation'
import { operatorHeaders } from '@/lib/client/operator-api'
import type { PageOption } from './page-options-menu'
import { CreatePostDialog } from './create-post-dialog'

type Target = {
  heard: HeardClient
  actor: string
  label: string
  roomId: string
  eventId: string
  blocked?: string
}
const reasons = [
  reportReason,
  'Incorrect AI or automation label',
  'Spam or scams',
  'Harassment or abuse',
  'Illegal content',
  'Breaks server rules',
  'Something else',
]
const button = 'heard-glass-action min-h-11 w-full rounded-full px-4 text-sm disabled:opacity-50'

export function usePostAccountTools({ heard, actor, label, roomId, eventId, blocked }: Target) {
  const remote = actor.startsWith('https://')
  const router = useRouter()
  const group = useId()
  const [dialog, setDialog] = useState<'block' | 'report' | null>(null)
  const [reason, choose] = useState('')
  const [note, write] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [notice, say] = useState('')
  const close = () => {
    setDialog(null)
    choose('')
    write('')
    fail('')
  }
  async function run(action: () => Promise<void>) {
    setBusy(true)
    fail('')
    say('')
    try {
      await action()
      close()
    } catch {
      fail('Could not finish. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  async function submit() {
    if (dialog === 'block') {
      if (remote) await blockFromFeeds(heard, actor, true)
      else await blockUser(heard.matrix, actor)
      say('Account blocked.')
      return
    }
    const res = await fetch('/api/reports', {
      method: 'POST',
      headers: { ...operatorHeaders(heard), 'content-type': 'application/json' },
      body: JSON.stringify({
        roomId,
        eventId,
        reportedUserId: actor,
        reason: reason + ' · ' + note.trim(),
        ...((reason === reportReason || reason === 'Incorrect AI or automation label') && {
          category: 'automation',
        }),
      }),
    })
    if (!res.ok) throw Error()
    say('Report sent to moderators. The post stays visible during review.')
  }
  const options: PageOption[] = []
  const relation = remote ? null : heard.relationTo?.(actor)
  if (
    (relation === 'connected' || relation === 'connecting') &&
    !heard.matrix.isUserIgnored?.(actor)
  ) {
    options.push({
      id: 'message',
      label: 'Message ' + label,
      onSelect: () =>
        void run(async () => {
          if (
            heard.matrix.isUserIgnored(actor) ||
            blockedByNotices(heard.matrix).some((n) => n.userId === actor) ||
            (await isBlockedBy(heard.matrix, actor))
          ) {
            say('Messaging is unavailable for this account.')
            return
          }
          const room = await heard.ensureDm(actor)
          router.push('/messages/' + encodeURIComponent(room))
        }),
    })
  }
  for (const id of ['block', 'report'] as const)
    options.push({
      id,
      label: id === 'report' ? 'Report post…' : remote ? 'Block from my feeds…' : 'Block account…',
      description: id === 'block' ? label : undefined,
      onSelect: () => {
        say('')
        fail('')
        setDialog(id)
      },
    })
  return {
    options: options.map((o) => ({
      ...o,
      disabled: busy || !!blocked,
      description: blocked ?? o.description,
    })),
    content: (
      <>
        {!dialog && (error || notice) && (
          <p role="status" className="px-4 text-sm">
            {error || notice}
          </p>
        )}
        {dialog && (
          <CreatePostDialog
            openRequested
            hideTrigger
            title={
              dialog === 'report'
                ? 'Report post'
                : remote
                  ? 'Block from my feeds?'
                  : 'Block account?'
            }
            context={label}
            className="post-audience-dialog pointer-events-auto text-left text-base font-normal"
            initialFocus="input"
            onRequestClose={close}
            closeDisabled={busy}
          >
            {() => (
              <div className="space-y-3" data-swipe-ignore="">
                {dialog === 'report' ? (
                  <>
                    <fieldset disabled={busy}>
                      <legend>What happened?</legend>
                      {reasons.map((r) => (
                        <label className="flex min-h-11 items-center gap-3" key={r}>
                          <input
                            type="radio"
                            name={group}
                            checked={reason === r}
                            onChange={() => choose(r)}
                          />
                          {r}
                        </label>
                      ))}
                    </fieldset>
                    <label className="block">
                      What did you notice?
                      <textarea
                        rows={2}
                        maxLength={900}
                        className="mt-1 block w-full rounded-xl border bg-background p-3 text-base"
                        value={note}
                        disabled={busy}
                        onChange={(e) => write(e.target.value)}
                      />
                    </label>
                    <p className="text-sm">
                      Your server’s moderators receive your name, the post reference and your
                      explanation. Leave out private messages.
                    </p>
                  </>
                ) : (
                  <p>
                    {remote
                      ? 'Hide this account’s posts and reposts across your feeds. You can undo this in Connections. They can still see public posts and reply on the Fediverse.'
                      : 'This ends your conversation and removes their access to your private posts. Unblocking won’t restore those connections.'}
                  </p>
                )}
                {error && <p role="alert">{error}</p>}
                <button
                  type="button"
                  className={button}
                  disabled={busy || (dialog === 'report' && (!reason || !note.trim()))}
                  onClick={() => void run(submit)}
                >
                  {busy ? 'Saving…' : dialog === 'report' ? 'Send report' : 'Block'}
                </button>
              </div>
            )}
          </CreatePostDialog>
        )}
      </>
    ),
  }
}

export function FeedBlocks({ heard }: { heard: HeardClient }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const actors = Array.from(feedBlocks(heard))
  if (!actors.length) return null
  return (
    <details>
      <summary className="min-h-11 cursor-pointer py-3">
        Blocked from my feeds ({actors.length})
      </summary>
      {actors.map((actor) => (
        <div key={actor} className="flex items-center justify-between gap-2 text-sm">
          <span className="break-all">{actor}</span>
          <button
            className="min-h-11 underline"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setError(false)
              try {
                await blockFromFeeds(heard, actor, false)
              } catch {
                setError(true)
              } finally {
                setBusy(false)
              }
            }}
          >
            Unblock
          </button>
        </div>
      ))}
      {error && <p role="alert">Could not unblock. Please try again.</p>}
    </details>
  )
}
