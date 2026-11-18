'use client'

import { createContext, memo, useContext, useEffect, useId, useState, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

/** Messages only make explicit web URLs clickable; never load Markdown's remote images. */
export function messageMarkdownUrl(value: string): string | undefined {
  if (!/^https?:\/\//i.test(value)) return undefined
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) ? url.href : undefined
  } catch {
    return undefined
  }
}

function MessageHeading({ children }: { children?: ReactNode }) {
  return <h3>{children}</h3>
}
const components: Components = {
  h1: MessageHeading,
  h2: MessageHeading,
  h3: MessageHeading,
  h4: MessageHeading,
  h5: MessageHeading,
  h6: MessageHeading,
  a: ({ href, children }) =>
    href ? (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc">
        {children}
      </a>
    ) : (
      <>{children}</>
    ),
  img: ({ src, alt }) =>
    typeof src === 'string' && src ? (
      <a href={src} target="_blank" rel="noopener noreferrer nofollow ugc">
        {alt || 'View image'}
      </a>
    ) : (
      <span>{alt || 'Image'}</span>
    ),
  table: ({ children }) => (
    <div className="message-markdown-scroll" role="region" aria-label="Message table" tabIndex={0}>
      <table>{children}</table>
    </div>
  ),
  pre: ({ children }) => (
    <pre className="message-markdown-scroll" aria-label="Code block" tabIndex={0}>
      {children}
    </pre>
  ),
}
const allowedElements = [
  'p',
  'br',
  'strong',
  'em',
  'del',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'hr',
  'a',
  'img',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'input',
]
const plugins = [remarkGfm]

/** Parsing is memoized: activity ticks and delivery receipts need not reparse long replies. */
export const FormattedMessage = memo(function FormattedMessage({
  text,
  overrides,
}: {
  text: string
  overrides?: Components
}) {
  return (
    <div className="message-markdown">
      <Markdown
        remarkPlugins={plugins}
        components={overrides ? { ...components, ...overrides } : components}
        allowedElements={allowedElements}
        skipHtml
        urlTransform={messageMarkdownUrl}
      >
        {text}
      </Markdown>
    </div>
  )
})

type Presentation = {
  id: string
  text: string
  markdown: boolean
  source: boolean
  toggle: () => void
  copy: () => Promise<void>
  copyStatus: 'idle' | 'copied' | 'failed'
}
const MessagePresentationContext = createContext<Presentation | null>(null)

/** Body and footer share per-message controls without changing the stored message. */
export function MessagePresentation({
  text,
  markdown = false,
  children,
}: {
  text?: string
  markdown?: boolean
  children: ReactNode
}) {
  const id = useId()
  const [source, setSource] = useState(false)
  const [copyStatus, setCopyStatus] = useState<Presentation['copyStatus']>('idle')
  useEffect(() => {
    if (copyStatus !== 'copied') return
    const timer = setTimeout(() => setCopyStatus('idle'), 2000)
    return () => clearTimeout(timer)
  }, [copyStatus])
  return (
    <MessagePresentationContext.Provider
      value={
        text
          ? {
              id,
              text,
              markdown,
              source,
              copyStatus,
              toggle: () => setSource((value) => !value),
              copy: async () => {
                try {
                  await navigator.clipboard.writeText(text)
                  setCopyStatus('copied')
                } catch {
                  setCopyStatus('failed')
                  if (markdown) setSource(true)
                }
              },
            }
          : null
      }
    >
      {children}
    </MessagePresentationContext.Provider>
  )
}

export function MessageMarkdown({ text, overrides }: { text: string; overrides?: Components }) {
  const presentation = useContext(MessagePresentationContext)
  if (!text) return null
  return (
    <div id={presentation?.id} className="message-rich-text">
      {presentation?.source && presentation.markdown ? (
        <pre className="message-markdown-source">{presentation.text}</pre>
      ) : (
        <FormattedMessage text={text} overrides={overrides} />
      )}
    </div>
  )
}

/** Compact actions sit in the same row as the timestamp for all text messages. */
export function MessageActions({ noun = 'message' }: { noun?: 'message' | 'post' }) {
  const presentation = useContext(MessagePresentationContext)
  if (!presentation) return null
  const label = presentation.source ? 'Show formatted' : 'Show Markdown'
  return (
    <>
      {presentation.markdown ? (
        <button
          type="button"
          className="message-action"
          aria-label={label}
          title={label}
          aria-controls={presentation.id}
          aria-pressed={presentation.source}
          onClick={presentation.toggle}
        >
          <svg
            aria-hidden="true"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16" />
          </svg>
        </button>
      ) : null}
      <button
        type="button"
        className="message-action"
        aria-label={`Copy ${noun}`}
        title={presentation.copyStatus === 'copied' ? 'Copied' : `Copy ${noun}`}
        onClick={() => void presentation.copy()}
      >
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {presentation.copyStatus === 'copied' ? (
            <path d="m5 12 4 4L19 6" />
          ) : (
            <>
              <rect x="8" y="8" width="12" height="13" rx="2" />
              <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3" />
            </>
          )}
        </svg>
      </button>
      <span
        role="status"
        className={presentation.copyStatus === 'failed' ? 'message-copy-error' : 'sr-only'}
      >
        {presentation.copyStatus === 'copied'
          ? 'Copied'
          : presentation.copyStatus === 'failed'
            ? `Could not copy. Select the ${noun} text to copy it.`
            : ''}
      </span>
    </>
  )
}
