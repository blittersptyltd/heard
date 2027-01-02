'use client'
import { forPublication } from '@/lib/client/publication-metadata'
import { DisclosureFields, useRules, readRules } from '@/components/publication-origin'

import { communityDiagnostic } from '@/lib/community-wording'
import { recordFederationTime } from '@/lib/client/federation-timing'
import { PostWarningFields } from './post-disclosure'
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  HERD_CONTENT_LABELS,
  HerdPostError,
  MAX_POST_LENGTH,
  heardGroupState,
  herdProfile,
  herdRoomPostProblem,
  isHerd,
  mediaUploadLimit,
  firstPostLink,
  type LinkPreview,
  postTextSchema,
  UploadTooLargeError,
  createPost,
  canSetQuotePolicy,
  editPost,
  encryptAttachmentForRoom,
  localpart,
  type HeardPost,
  type PostWarnings,
  uploadAttachment,
  type HeardClient,
} from '@heard/core'
import { requireGroupRules, GroupRulesRequiredError } from '@/lib/client/group-rules'
import { AttachmentVideo } from '@/components/attachment-video'
import { prepareVideo, VideoInputError, isVideoFile } from '@/lib/client/videos'
import { prepareImage } from '@/lib/client/images'
import { attachLinkPreview, PreviewCard, useLinkPreviewDraft } from '@/components/link-preview'
import { AttachmentImage } from '@/components/attachment-image'
import { PhotoPicker } from '@/components/photo-picker'
import { Avatar } from '@/components/person'
import { preparePublicPost, syncPublicPostMentions } from '@/lib/client/post-mentions'
import { useMentionSearch } from '@/lib/client/mention-search'
import { MentionSearchStatus } from '@/components/mention-text'
import { EmojiPicker } from '@/components/emoji-picker'
import { ComposerSubmitButton } from '@/components/composer-submit-button'
import { DropHint } from '@/components/drop-hint'
import {
  pastedImages,
  rejectedFilesMessage,
  splitAttachable,
  useFileDrop,
} from '@/lib/client/file-drop'

export interface Audience {
  label: string
  roomId: string
}

/**
 * Composer for posts. With one audience it posts there; with several (connections
 * and everyone) the person picks per post. Public posts are never encrypted.
 */
export function PostComposer({
  heard,
  audiences,
  audienceLabel = 'Who can see this',
  onPosted,
  post,
  onCancel,
}: {
  heard: HeardClient
  audienceLabel?: string
  audiences: Audience[]
  post?: HeardPost
  onCancel?: () => void
  onPosted?: () => void
}) {
  const policy = useRules()
  const photoInputId = useId()
  const progressId = useId()
  const editor = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(post?.body ?? '')
  const [mentions, setMentions] = useState<string[]>(post?.mentions ?? [])
  const [mentionQuery, setMentionQuery] = useState<string | null>(null)
  const { options: mentionOptions, status: mentionStatus } = useMentionSearch(heard, mentionQuery)
  const linkDraft = useLinkPreviewDraft(
    heard,
    text,
    post?.preview
      ? { url: firstPostLink(post.body) ?? post.preview.url, data: post.preview }
      : undefined,
  )
  const link = linkDraft.link
  const activePreview = linkDraft.preview
  const loadingPreview = linkDraft.loading
  useEffect(() => {
    const el = editor.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(320, Math.max(80, el.scrollHeight))}px`
  }, [text])
  const [existingVideos, setExistingVideos] = useState(post?.videos ?? [])
  const [existingImages, setExistingImages] = useState(post?.images ?? [])
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [audience, setAudience] = useState(0)
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files])
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews])
  const target = audiences[Math.min(audience, audiences.length - 1)]
  const targetRoom = target ? heard.matrix.getRoom(target.roomId) : null
  // A community's profile decides which kinds of posts it takes; other rooms take everything.
  const profile = targetRoom && isHerd(targetRoom) ? herdProfile(targetRoom) : null
  const allows = (type: 'photos' | 'video' | 'questions') =>
    !profile || profile.contentTypes.includes(type)
  const [warnings, setWarnings] = useState<PostWarnings>({
    disclosure: post?.disclosure ? { ...post.disclosure, declared: false } : undefined,
    contentWarning: post?.contentWarning,
    sensitive: post?.sensitive,
  })
  const [allowQuotes, setAllowQuotes] = useState(post?.allowQuotes === true)
  const publicTarget = canSetQuotePolicy(targetRoom)
  const group = targetRoom && heardGroupState(targetRoom)
  const publicProfile = publicTarget && group?.audience === 'everyone' && group.kind === 'profile'
  useEffect(() => {
    if (publicProfile) void preparePublicPost()
  }, [publicProfile])
  const [question, setQuestion] = useState(post?.question ?? false)

  const drop = useFileDrop({ disabled: busy !== null, onFiles: (dropped) => dropFiles(dropped) })

  // Media labels follow the attachment when another item is removed or reordered.
  const order = useMemo(
    () => [
      ...existingImages,
      ...files.filter((f) => !isVideoFile(f)),
      ...existingVideos,
      ...files.filter(isVideoFile),
    ],
    [existingImages, existingVideos, files],
  )
  const previous = useRef(order)
  useEffect(() => {
    const before = previous.current
    previous.current = order
    if (before === order) return
    setWarnings((w) =>
      !w.disclosure
        ? w
        : {
            ...w,
            disclosure: {
              ...w.disclosure,
              declared: false,
              aiMedia: order.flatMap((file, i) =>
                w.disclosure?.aiMedia?.includes(before.indexOf(file)) ? [i] : [],
              ),
            },
          },
    )
  }, [order])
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
    if (busy) return
    setBusy('Checking posting rules…')
    const current = await readRules().catch(() => null)
    setBusy(null)
    if (!current) {
      setError('Could not check posting rules. Try again.')
      return
    }
    if (current.declaration && !warnings.disclosure?.declared) {
      setError('Confirm the AI declaration before posting.')
      return
    }
    if (
      current.generated === 'block' &&
      (warnings.disclosure?.aiText || warnings.disclosure?.aiMedia?.length)
    ) {
      setError('This server does not accept AI-generated work.')
      return
    }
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
    const problem =
      targetRoom &&
      herdRoomPostProblem(
        targetRoom,
        {
          body,
          images: [...existingImages, ...files.filter((f) => !isVideoFile(f))],
          videos: [...existingVideos, ...files.filter((f) => isVideoFile(f))],
          preview: activePreview ?? undefined,
          question: question && allows('questions'),
        },
        heard.userId,
      )
    if (problem) {
      setError(communityDiagnostic(problem))
      return
    }
    setError(null)
    const click = event.timeStamp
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
        if (typeof activePreview.image === 'string') setBusy('Preparing link preview…')
        preview = await attachLinkPreview(heard, room, activePreview)
      }
      if (post && room.hasEncryptionStateEvent()) {
        setBusy('Securing attachments…')
        for (let i = 0; i < images.length; i++)
          images[i] = await encryptAttachmentForRoom(heard.matrix, room, images[i]!)
        for (let i = 0; i < videos.length; i++)
          videos[i] = await encryptAttachmentForRoom(heard.matrix, room, videos[i]!)
        if (preview?.image)
          preview = {
            ...preview,
            image: await encryptAttachmentForRoom(heard.matrix, room, preview.image),
          }
      }
      setBusy(post ? 'Saving…' : 'Posting…')
      if (heardGroupState(room)?.kind === 'shared') await requireGroupRules(heard, room.roomId)
      const activeMentions = mentions.filter((userId) => body.includes(`@${localpart(userId)}`))
      // Long drafts may outlive the original connection.
      if (publicProfile) void preparePublicPost()
      if (publicProfile) recordFederationTime('post.beforeMatrix', click)
      const eventId = post
        ? await editPost(
            forPublication(heard.matrix, warnings.disclosure, post),
            post,
            body,
            images,
            preview,
            videos,
            activeMentions,
            allowQuotes,
            warnings,
          )
        : await createPost(
            forPublication(heard.matrix, warnings.disclosure),
            target.roomId,
            body,
            images,
            preview,
            videos,
            activeMentions,
            {
              ...warnings,
              question: question && allows('questions'),
              allowQuotes: publicTarget && allowQuotes,
            },
          )
      if (heardGroupState(room)?.audience === 'everyone') {
        try {
          recordFederationTime('post.matrix', click)
          const response = await syncPublicPostMentions(
            heard,
            target.roomId,
            post?.eventId ?? eventId,
          )
          recordFederationTime('post.saved', click, response)
        } catch {
          setError(
            'The post was shared, but its tags could not be delivered. Edit and save to retry.',
          )
          return
        }
      }
      setText('')
      setMentions([])
      setFiles([])
      setQuestion(false)
      setWarnings({})
      onPosted?.()
    } catch (err) {
      setError(
        err instanceof UploadTooLargeError
          ? `That file is too big. The limit is ${Math.round(err.limit / 1024 / 1024)} MB.`
          : err instanceof VideoInputError ||
              err instanceof GroupRulesRequiredError ||
              err instanceof HerdPostError
            ? err instanceof HerdPostError
              ? communityDiagnostic(err.message)
              : err.message
            : post
              ? 'Could not save changes. Try again.'
              : 'Could not post. Try again.',
      )
    } finally {
      setBusy(null)
    }
  }

  function updateText(value: string) {
    setWarnings((w) =>
      w.disclosure?.declared ? { ...w, disclosure: { ...w.disclosure, declared: false } } : w,
    )
    setText(value)
    setMentions((current) => current.filter((userId) => value.includes(`@${localpart(userId)}`)))
  }

  function dropFiles(dropped: File[]): void {
    const { accepted, rejected } = splitAttachable(dropped, 'media')
    if (rejected.length) setError(rejectedFilesMessage('media'))
    else addFiles(accepted)
  }

  if (!target) return null

  return (
    <form
      onSubmit={submit}
      data-testid="post-composer"
      className="drop-target relative rounded-lg border border-gray-200 p-3 dark:border-gray-800"
      {...drop.dropProps}
    >
      <DropHint active={drop.dragging} label="Drop to add photos or videos" />
      <div className="post-composer-content">
        <textarea
          ref={editor}
          aria-label={post ? 'Edit post text' : 'Share something'}
          autoFocus={!!post}
          disabled={busy !== null}
          value={text}
          onChange={(e) => {
            updateText(e.target.value)
            const beforeCursor = e.target.value.slice(0, e.target.selectionStart)
            setMentionQuery(beforeCursor.match(/(?:^|\s)@([a-z0-9._-]{1,64})$/i)?.[1] ?? null)
          }}
          onPaste={(event) => {
            const images = pastedImages(event)
            if (images.length) addFiles(images)
          }}
          placeholder="Share something"
          rows={3}
          maxLength={MAX_POST_LENGTH}
          className="w-full resize-none bg-transparent text-base outline-none"
        />
        {mentionQuery ? (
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
                <Avatar
                  heard={heard}
                  userId={option.userId}
                  mxc={option.avatarUrl}
                  name={option.name}
                  size={36}
                />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{option.name}</span>
                  <span className="block truncate text-xs text-gray-500">{option.userId}</span>
                </span>
              </button>
            ))}
            <MentionSearchStatus status={mentionStatus} hasOptions={mentionOptions.length > 0} />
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
                  onClick={linkDraft.dismiss}
                >
                  Remove preview
                </button>
              </>
            ) : loadingPreview ? (
              <p role="status" className="text-sm text-gray-500">
                Loading preview…
              </p>
            ) : linkDraft.failed ? (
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
                  onClick={() =>
                    setExistingImages((images) => images.filter((_, i) => i !== index))
                  }
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
        {previews.length ? (
          <div className="mt-2 flex shrink-0 gap-2 overflow-x-auto" data-testid="composer-previews">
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
        {profile ? (
          <p data-testid="herd-allows" className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            This community takes:{' '}
            {profile.contentTypes.map((type) => HERD_CONTENT_LABELS[type]).join(', ')}.
          </p>
        ) : null}
        {allows('video') ? (
          <p className="mt-2 text-xs text-gray-500">
            Videos: MP4, MOV or WebM, up to 3 minutes and 24 MB. Your server may allow less.
          </p>
        ) : null}
        {error ? (
          <p data-testid="composer-error" className="mt-2 text-sm text-red-600">
            {error}
          </p>
        ) : null}
      </div>
      <DisclosureFields
        required={policy.declaration}
        blocked={policy.generated === 'block'}
        disabled={busy !== null}
        value={warnings.disclosure}
        onChange={(disclosure) => setWarnings({ ...warnings, disclosure })}
        media={[
          ...existingImages.map((_, i) => 'photo ' + (i + 1)),
          ...files
            .filter((f) => !isVideoFile(f))
            .map((f, i) => 'photo ' + (i + 1 + existingImages.length) + ' · ' + f.name),
          ...existingVideos.map((_, i) => 'video ' + (i + 1)),
          ...files.filter(isVideoFile).map((f) => 'video · ' + f.name),
        ]}
      />
      <PostWarningFields value={warnings} onChange={setWarnings} disabled={busy !== null} />
      <div className="post-composer-actions mt-2 flex flex-wrap items-center gap-2">
        {allows('photos') || allows('video') ? (
          <PhotoPicker
            compact
            id={photoInputId}
            testId="post-photo-input"
            video={allows('video')}
            multiple
            disabled={busy !== null}
            onPick={addFiles}
          />
        ) : null}
        {profile?.contentTypes.includes('questions') && !post ? (
          <label className="inline-flex h-10 items-center gap-2 rounded-full border border-gray-300 px-3 text-sm dark:border-gray-700">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={question}
              disabled={busy !== null}
              onChange={(e) => setQuestion(e.target.checked)}
            />
            Ask as a question
          </label>
        ) : null}
        <EmojiPicker
          target={editor}
          value={text}
          onChange={(value) => {
            updateText(value)
            setMentionQuery(null)
          }}
          maxLength={MAX_POST_LENGTH}
          disabled={busy !== null}
          placement="below"
          align="start"
        />
        {!post && (audiences.length > 1 || audienceLabel === 'Post to community') ? (
          <span className="relative min-w-40 max-w-48 flex-1">
            <select
              aria-label={audienceLabel}
              data-testid="audience"
              disabled={busy !== null}
              value={audience}
              onChange={(e) => setAudience(Number(e.target.value))}
              className="min-h-11 w-full min-w-0 appearance-none rounded-full border border-gray-300 bg-white py-2 pl-4 pr-10 text-base dark:border-gray-700 dark:bg-gray-900"
            >
              {audiences.map((a, i) => (
                <option key={a.roomId} value={i}>
                  {a.label}
                </option>
              ))}
            </select>
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </span>
        ) : null}
        {publicTarget && (
          <label className="inline-flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              disabled={busy !== null}
              checked={allowQuotes}
              onChange={(e) => setAllowQuotes(e.target.checked)}
            />
            Allow quoting
          </label>
        )}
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
        <ComposerSubmitButton
          label={post ? 'Save changes' : 'Post'}
          busyLabel={busy ?? 'Posting…'}
          busy={busy !== null}
          describedBy={progressId}
          disabled={
            busy !== null ||
            loadingPreview ||
            (!text.trim() &&
              files.length === 0 &&
              existingImages.length === 0 &&
              existingVideos.length === 0)
          }
          className="ml-auto"
        />
      </div>
      <p
        id={progressId}
        role="status"
        aria-label="Post progress"
        aria-live="polite"
        className="mt-2 min-h-5 shrink-0 text-right text-sm text-muted-foreground"
      >
        {busy}
      </p>
    </form>
  )
}
