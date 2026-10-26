'use client'

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  MAX_POST_LENGTH,
  heardGroupState,
  mediaUploadLimit,
  firstPostLink,
  type LinkPreview,
  postTextSchema,
  UploadTooLargeError,
  createPost,
  editPost,
  localpart,
  type HeardPost,
  uploadAttachment,
  type HeardClient,
} from '@heard/core'
import { requireGroupRules, GroupRulesRequiredError } from '@/lib/client/group-rules'
import { AttachmentVideo } from '@/components/attachment-video'
import { prepareVideo, VideoInputError, isVideoFile } from '@/lib/client/videos'
import { prepareImage } from '@/lib/client/images'
import { fetchLinkPreview, PreviewCard, type FetchedPreview } from '@/components/link-preview'
import { AttachmentImage } from '@/components/attachment-image'
import { PhotoPicker } from '@/components/photo-picker'
import { Avatar } from '@/components/person'
import { syncPublicPostMentions } from '@/lib/client/post-mentions'
import { searchAi } from '@/lib/client/ai-directory'

export interface Audience {
  label: string
  roomId: string
}

interface MentionOption {
  userId: string
  name: string
  avatarUrl: string | null
}

/**
 * Composer for posts. With one audience it posts there; with several (connections
 * and everyone) the person picks per post. Public posts are never encrypted.
 */
export function PostComposer({
  heard,
  audiences,
  onPosted,
  post,
  onCancel,
}: {
  heard: HeardClient
  audiences: Audience[]
  post?: HeardPost
  onCancel?: () => void
  onPosted?: () => void
}) {
  const photoInputId = useId()
  const editor = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(post?.body ?? '')
  const [mentions, setMentions] = useState<string[]>(post?.mentions ?? [])
  const [mentionQuery, setMentionQuery] = useState<string | null>(null)
  const [mentionOptions, setMentionOptions] = useState<MentionOption[]>([])
  const link = firstPostLink(text)
  const [linkPreview, setLinkPreview] = useState<{
    url: string
    data: FetchedPreview | LinkPreview
  } | null>(() =>
    post?.preview
      ? { url: firstPostLink(post.body) ?? post.preview.url, data: post.preview }
      : null,
  )
  const [dismissedLink, setDismissedLink] = useState<string | null>(null)
  const [failedLink, setFailedLink] = useState<string | null>(null)
  const activePreview = linkPreview && linkPreview.url === link ? linkPreview.data : null
  const loadingPreview = !!link && !activePreview && dismissedLink !== link && failedLink !== link
  useEffect(() => {
    if (!link || activePreview || dismissedLink === link || failedLink === link) return
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const data = await fetchLinkPreview(heard, link)
        if (!cancelled) setLinkPreview({ url: link, data })
      } catch {
        if (!cancelled) setFailedLink(link)
      }
    }, 600)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [heard, link, activePreview, dismissedLink, failedLink])
  useEffect(() => {
    const el = editor.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(320, Math.max(80, el.scrollHeight))}px`
  }, [text])
  useEffect(() => {
    if (!mentionQuery) return
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const [result, publicAi] = await Promise.all([
          heard.matrix.searchUserDirectory({ term: mentionQuery, limit: 8 }),
          searchAi(heard, mentionQuery, 0).catch(() => []),
        ])
        if (cancelled) return
        const options = [
          ...result.results.map((entry) => ({
            userId: entry.user_id,
            name: entry.display_name?.trim() || localpart(entry.user_id),
            avatarUrl: entry.avatar_url ?? null,
          })),
          ...publicAi.map((entry) => ({
            userId: entry.userId,
            name: entry.name,
            avatarUrl: entry.avatarMxc,
          })),
        ]
        setMentionOptions(
          [...new Map(options.map((option) => [option.userId, option])).values()]
            .filter((entry) => entry.userId !== heard.userId)
            .slice(0, 8),
        )
      } catch {
        if (!cancelled) setMentionOptions([])
      }
    }, 180)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [heard, mentionQuery])
  const [existingVideos, setExistingVideos] = useState(post?.videos ?? [])
  const [existingImages, setExistingImages] = useState(post?.images ?? [])
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [audience, setAudience] = useState(0)
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files])
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews])
  const target = audiences[Math.min(audience, audiences.length - 1)]

  function addFiles(picked: File[]): void {
    if (busy) return

    const next = [...files, ...picked]
    if (existingVideos.length + next.filter((f) => isVideoFile(f)).length > 1) {
      setError('Choose one video per post.')
      return
    }
    if (existingImages.length + next.filter((f) => !isVideoFile(f)).length > 6) {
      setError('Choose up to six photos per post.')
      return
    }
    setError(null)
    setFiles(next)
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    const parsed = postTextSchema.safeParse(text)
    if (!parsed.success) {
      setError('Posts can contain up to 25,000 characters.')
      return
    }
    const body = parsed.data
    if (
      busy ||
      loadingPreview ||
      (!body && files.length === 0 && existingImages.length === 0 && existingVideos.length === 0) ||
      !target
    )
      return
    setError(null)
    setBusy('Preparing…')
    try {
      const room = heard.matrix.getRoom(target.roomId)
      if (room && heardGroupState(room)?.kind === 'shared')
        await requireGroupRules(heard, room.roomId)
      if (!room) throw new Error('no room')
      const images = [...existingImages]
      const videos = [...existingVideos]
      for (const [i, file] of files.entries()) {
        setBusy(`Uploading file ${i + 1} of ${files.length}…`)
        if (isVideoFile(file)) {
          videos.push(
            await uploadAttachment(
              heard.matrix,
              room,
              await prepareVideo(file, await mediaUploadLimit(heard.matrix)),
            ),
          )
        } else images.push(await uploadAttachment(heard.matrix, room, await prepareImage(file)))
      }
      let preview: LinkPreview | undefined
      if (activePreview) {
        const { image, ...metadata } = activePreview
        preview = metadata
        if (typeof image === 'string') {
          setBusy('Preparing link preview…')
          const blob = await (await fetch(image)).blob()
          preview.image = await uploadAttachment(
            heard.matrix,
            room,
            await prepareImage(new File([blob], 'preview', { type: blob.type })),
          )
        }
      }
      if (activePreview?.image && typeof activePreview.image !== 'string' && preview)
        preview.image = activePreview.image
      setBusy(post ? 'Saving…' : 'Posting…')
      if (heardGroupState(room)?.kind === 'shared') await requireGroupRules(heard, room.roomId)
      const activeMentions = mentions.filter((userId) => body.includes(`@${localpart(userId)}`))
      const eventId = post
        ? await editPost(heard.matrix, post, body, images, preview, videos, activeMentions)
        : await createPost(
            heard.matrix,
            target.roomId,
            body,
            images,
            preview,
            videos,
            activeMentions,
          )
      if (heardGroupState(room)?.audience === 'everyone') {
        try {
          await syncPublicPostMentions(heard, target.roomId, post?.eventId ?? eventId)
        } catch {
          setError(
            'The post was shared, but its tags could not be delivered. Edit and save to retry.',
          )
          return
        }
      }
      setLinkPreview(null)
      setText('')
      setMentions([])
      setFiles([])
      onPosted?.()
    } catch (err) {
      setError(
        err instanceof UploadTooLargeError
          ? `That file is too big. The limit is ${Math.round(err.limit / 1024 / 1024)} MB.`
          : err instanceof VideoInputError || err instanceof GroupRulesRequiredError
            ? err.message
            : post
              ? 'Could not save changes. Try again.'
              : 'Could not post. Try again.',
      )
    } finally {
      setBusy(null)
    }
  }

  if (!target) return null

  return (
    <form
      onSubmit={submit}
      className="relative rounded-lg border border-gray-200 p-3 dark:border-gray-800"
    >
      <textarea
        ref={editor}
        aria-label={post ? 'Edit post text' : 'Share something'}
        autoFocus={!!post}
        disabled={busy !== null}
        value={text}
        onChange={(e) => {
          const value = e.target.value
          if (firstPostLink(value) !== link) {
            setDismissedLink(null)
            setFailedLink(null)
            setLinkPreview(null)
          }
          setText(value)
          setMentions((current) =>
            current.filter((userId) => value.includes(`@${localpart(userId)}`)),
          )
          const beforeCursor = value.slice(0, e.target.selectionStart)
          setMentionQuery(beforeCursor.match(/(?:^|\s)@([a-z0-9._-]{1,64})$/i)?.[1] ?? null)
        }}
        onPaste={(event) => {
          const images = Array.from(event.clipboardData.files).filter((file) =>
            file.type.startsWith('image/'),
          )
          if (!images.length) return
          event.preventDefault()
          addFiles(images)
        }}
        placeholder="Share something"
        rows={3}
        maxLength={MAX_POST_LENGTH}
        className="w-full resize-none bg-transparent text-base outline-none"
      />
      {mentionQuery && mentionOptions.length ? (
        <div
          role="listbox"
          aria-label="People to tag"
          className="absolute right-3 left-3 z-20 max-h-64 overflow-y-auto rounded-xl border border-gray-200 bg-white p-1 shadow-lg dark:border-gray-700 dark:bg-gray-900"
        >
          {mentionOptions.map((option) => (
            <button
              key={option.userId}
              type="button"
              role="option"
              aria-selected="false"
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-gray-100 focus:bg-gray-100 dark:hover:bg-gray-800 dark:focus:bg-gray-800"
              onClick={() => {
                const input = editor.current
                const cursor = input?.selectionStart ?? text.length
                const token = `@${mentionQuery}`
                const start = Math.max(0, cursor - token.length)
                const handle = `@${localpart(option.userId)}`
                const next = `${text.slice(0, start)}${handle} ${text.slice(cursor)}`
                setText(next)
                setMentions((current) => Array.from(new Set([...current, option.userId])))
                setMentionQuery(null)
                requestAnimationFrame(() => {
                  const position = start + handle.length + 1
                  input?.focus()
                  input?.setSelectionRange(position, position)
                })
              }}
            >
              <Avatar heard={heard} mxc={option.avatarUrl} name={option.name} size={36} />
              <span className="min-w-0">
                <span className="block truncate font-medium">{option.name}</span>
                <span className="block truncate text-xs text-gray-500">{option.userId}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {text.length >= MAX_POST_LENGTH - 2500 && (
        <p className="text-right text-xs text-gray-500" role="status">
          {text.length.toLocaleString('en-US')} / 25,000 characters
        </p>
      )}
      {link && (
        <div className="my-3">
          {activePreview ? (
            <>
              <PreviewCard heard={heard} preview={activePreview} />
              <button
                type="button"
                disabled={busy !== null}
                className="mt-2 text-sm underline"
                onClick={() => {
                  setDismissedLink(link)
                  setLinkPreview(null)
                }}
              >
                Remove preview
              </button>
            </>
          ) : loadingPreview ? (
            <p role="status" className="text-sm text-gray-500">
              Loading preview…
            </p>
          ) : failedLink === link ? (
            <p className="text-sm text-gray-500">The link will be included without a preview.</p>
          ) : null}
        </div>
      )}
      {existingVideos.map((video, index) => (
        <div key={video.file?.url ?? video.url}>
          <AttachmentVideo heard={heard} attachment={video} />
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => setExistingVideos((v) => v.filter((_, i) => i !== index))}
          >
            Remove video
          </button>
        </div>
      ))}
      {existingImages.length > 0 && (
        <div className="my-3 flex flex-wrap gap-2">
          {existingImages.map((image, index) => (
            <div key={image.file?.url ?? image.url} className="w-24">
              <AttachmentImage heard={heard} attachment={image} className="h-20" />
              <button
                type="button"
                disabled={busy !== null}
                aria-label={`Remove photo ${index + 1}`}
                className="text-sm underline"
                onClick={() => setExistingImages((images) => images.filter((_, i) => i !== index))}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
      {previews.length ? (
        <div className="mt-2 flex gap-2 overflow-x-auto" data-testid="composer-previews">
          {previews.map((src, i) =>
            files[i] && isVideoFile(files[i]) ? (
              <div key={src} className="shrink-0">
                <video
                  src={src}
                  controls
                  muted
                  playsInline
                  preload="metadata"
                  className="h-20 w-28"
                  aria-label="Selected video"
                />
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => setFiles((f) => f.filter((_, j) => j !== i))}
                >
                  Remove video
                </button>
              </div>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- local preview
              <img
                key={src}
                src={src}
                alt=""
                className="h-20 w-20 shrink-0 rounded object-cover"
                onClick={() => {
                  if (!busy) setFiles((f) => f.filter((_, j) => j !== i))
                }}
              />
            ),
          )}
        </div>
      ) : null}
      <p className="mt-2 text-xs text-gray-500">
        Videos: MP4, MOV or WebM, up to 3 minutes and 24 MB. Your server may allow less.
      </p>
      {error ? (
        <p data-testid="composer-error" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <PhotoPicker
          id={photoInputId}
          testId="post-photo-input"
          video
          multiple
          disabled={busy !== null}
          onPick={addFiles}
        />
        {!post && audiences.length > 1 ? (
          <select
            aria-label="Who can see this"
            data-testid="audience"
            value={audience}
            onChange={(e) => setAudience(Number(e.target.value))}
            className="h-10 rounded-full border border-gray-300 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900"
          >
            {audiences.map((a, i) => (
              <option key={a.roomId} value={i}>
                {a.label}
              </option>
            ))}
          </select>
        ) : null}
        {onCancel && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={onCancel}
            className="h-10 rounded-full border px-4 text-sm"
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={
            busy !== null ||
            loadingPreview ||
            (!text.trim() &&
              files.length === 0 &&
              existingImages.length === 0 &&
              existingVideos.length === 0)
          }
          className="ml-auto h-10 rounded-full bg-gray-900 px-5 text-sm font-medium text-white disabled:opacity-60 dark:bg-white dark:text-gray-900"
        >
          {busy ?? (post ? 'Save changes' : 'Post')}
        </button>
      </div>
    </form>
  )
}
