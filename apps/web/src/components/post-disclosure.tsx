'use client'

import { createContext, useContext, useState, type ReactNode } from 'react'
import { MAX_CONTENT_WARNING, type PostWarnings } from '@heard/core/post-identity'

export function PostWarningFields({
  value,
  onChange,
  disabled,
}: {
  value: PostWarnings
  onChange: (value: PostWarnings) => void
  disabled: boolean
}) {
  return (
    <details className="my-2 text-sm">
      <summary className="min-h-11 w-fit cursor-pointer py-3 font-medium">
        Content warning and sensitive media
      </summary>
      <label className="block">
        Content warning
        <input
          type="text"
          maxLength={MAX_CONTENT_WARNING}
          disabled={disabled}
          className="mt-1 block min-h-11 w-full rounded-lg border border-current/25 px-3 text-base"
          placeholder="e.g. Season finale spoilers"
          value={value.contentWarning ?? ''}
          onChange={(e) => onChange({ ...value, contentWarning: e.target.value })}
        />
      </label>
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          checked={!!value.sensitive}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, sensitive: e.target.checked })}
        />
        Mark media as sensitive
      </label>
    </details>
  )
}

type Reveal = 'covered' | 'caption' | 'media'
const WarningsEnabled = createContext(true)
const CoverSensitiveMedia = createContext(true)

export function useMediaCovered(sensitive?: boolean) {
  return useContext(CoverSensitiveMedia) && !!sensitive
}

export function usePostWarning(warning?: string) {
  return useContext(WarningsEnabled) ? warning : undefined
}

const RevealContext = createContext<{
  states: ReadonlyMap<string, Reveal>
  set: (id: string, value: Reveal) => void
} | null>(null)

/** Lives with this feed so its cards and focus dialog share the reader's choices. */
export function PostDisclosureScope({
  children,
  warningsEnabled = true,
  coverSensitiveMedia = true,
}: {
  children: ReactNode
  warningsEnabled?: boolean
  coverSensitiveMedia?: boolean
}) {
  const [states, setStates] = useState(() => new Map<string, Reveal>())
  function set(id: string, value: Reveal) {
    setStates((previous) => {
      const next = new Map(previous)
      if (value === 'covered') next.delete(id)
      else next.set(id, value)
      return next
    })
  }
  return (
    <WarningsEnabled.Provider value={warningsEnabled}>
      <CoverSensitiveMedia.Provider value={coverSensitiveMedia}>
        <RevealContext.Provider value={{ states, set }}>{children}</RevealContext.Provider>
      </CoverSensitiveMedia.Provider>
    </WarningsEnabled.Provider>
  )
}

type DisclosureProps = PostWarnings & {
  children: ReactNode
  caption?: ReactNode
  postId?: string
  photoCount?: number
  photoPreview?: ReactNode
  mediaWidth?: number
  mediaHeight?: number
  hasVideo?: boolean
}

export function PostDisclosure(props: DisclosureProps) {
  const contentWarning = usePostWarning(props.contentWarning)
  const sensitive = useMediaCovered(props.sensitive)
  if (!contentWarning && !sensitive) return <>{props.children}</>
  const id = JSON.stringify([props.postId, contentWarning, sensitive])
  return (
    <Disclosure key={id} {...props} sensitive={sensitive} contentWarning={contentWarning} id={id} />
  )
}

function RevealLabel({ revealed }: { revealed: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 align-middle">
      <svg
        aria-hidden="true"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
        <circle cx="12" cy="12" r="3" />
        {revealed && <path d="m3 3 18 18" />}
      </svg>
      {revealed ? 'Hide' : 'Show'}
    </span>
  )
}

function Disclosure({
  id,
  postId,
  contentWarning,
  sensitive,
  caption,
  photoCount = 0,
  photoPreview,
  mediaWidth,
  mediaHeight,
  hasVideo,
  children,
}: DisclosureProps & { id: string }) {
  const scope = useContext(RevealContext)
  const [local, setLocal] = useState<Reveal>('covered')
  const shared = postId ? scope : null
  const state = shared ? (shared.states.get(id) ?? 'covered') : local
  function set(value: Reveal) {
    if (shared) shared.set(id, value)
    else setLocal(value)
  }
  const expanded = !contentWarning || state !== 'covered'
  const revealed = state === 'media'
  const mediaRatio =
    photoCount <= 1 && mediaWidth && mediaHeight ? `${mediaWidth} / ${mediaHeight}` : undefined
  const overlay = revealed && (photoCount > 0 || hasVideo)
  const subject = photoCount === 1 ? 'photo' : photoCount > 1 ? 'photos' : 'media'
  return (
    <>
      {contentWarning && (
        <div className="relative z-20 mx-3 my-2 flex items-center gap-3 rounded-lg border border-amber-700/30 bg-amber-400/15 px-3 py-1 text-sm dark:border-amber-400/35 dark:bg-amber-400/10">
          <div className="min-w-0 flex-1 py-1 [overflow-wrap:anywhere]">
            <span className="block text-xs font-semibold text-amber-900 dark:text-amber-300">
              Content warning
            </span>
            {contentWarning}
          </div>
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? 'Hide post' : 'Show post'}
            className="pointer-events-auto inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded hover:underline underline-offset-2"
            onClick={(event) => {
              event.stopPropagation()
              set(expanded ? 'covered' : 'caption')
            }}
          >
            <RevealLabel revealed={expanded} />
          </button>
        </div>
      )}
      {expanded && (
        <>
          {sensitive && (!revealed || !contentWarning) && (
            <>
              <div
                className={
                  revealed
                    ? overlay
                      ? 'relative z-20 h-0'
                      : 'relative z-20 mx-3 my-2'
                    : 'sensitive-cover z-20'
                }
                style={!revealed && mediaRatio ? { aspectRatio: mediaRatio } : undefined}
                data-carousel-cover={photoCount > 1 || undefined}
                data-media={photoCount ? 'photo' : hasVideo ? 'video' : undefined}
              >
                {!revealed && photoPreview && (
                  <div aria-hidden="true" inert className="sensitive-cover-preview">
                    {photoPreview}
                  </div>
                )}
                <button
                  type="button"
                  aria-expanded={revealed}
                  aria-label={(revealed ? 'Hide ' : 'Show ') + subject}
                  className={
                    overlay
                      ? 'pointer-events-auto absolute top-2 left-2 inline-flex min-h-11 items-center rounded-lg bg-black/75 px-3 text-sm text-white'
                      : revealed
                        ? 'pointer-events-auto min-h-11 text-sm underline underline-offset-2'
                        : 'relative grid h-full w-full place-items-center pointer-events-auto'
                  }
                  onClick={(event) => {
                    event.stopPropagation()
                    set(revealed ? 'caption' : 'media')
                  }}
                >
                  <span className={revealed ? undefined : 'sensitive-cover-label'}>
                    {!revealed && <strong className="block">Sensitive media</strong>}
                    <RevealLabel revealed={revealed} />
                  </span>
                </button>
              </div>
              {!revealed && caption}
            </>
          )}
          {(!sensitive || revealed) && children}
        </>
      )}
    </>
  )
}

/** Third-party hosts are contacted only once the reader reveals the original. */
export function BlurredPhoto({ src }: { src?: string }) {
  if (!src?.startsWith('/') || src.startsWith('//') || src.includes('\\')) return null
  // eslint-disable-next-line @next/next/no-img-element -- local, decorative preview
  return <img src={src} alt="" loading="lazy" decoding="async" draggable={false} />
}
