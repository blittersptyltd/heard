'use client'

import { memo, useId, useState, type ReactNode } from 'react'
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
export const FormattedMessage = memo(function FormattedMessage({ text }: { text: string }) {
  return (
    <div className="message-markdown">
      <Markdown
        remarkPlugins={plugins}
        components={components}
        allowedElements={allowedElements}
        skipHtml
        urlTransform={messageMarkdownUrl}
      >
        {text}
      </Markdown>
    </div>
  )
})

export function MessageMarkdown({ text }: { text: string }) {
  const id = useId()
  const [source, setSource] = useState(false)
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')
  if (!text) return null
  return (
    <div className="message-rich-text">
      <div id={id}>
        {source ? (
          <pre className="message-markdown-source">{text}</pre>
        ) : (
          <FormattedMessage text={text} />
        )}
      </div>
      <div className="message-markdown-actions">
        <button
          type="button"
          aria-controls={id}
          aria-pressed={source}
          onClick={() => setSource(!source)}
        >
          {source ? 'Show formatted' : 'Show Markdown'}
        </button>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text)
              setCopy('copied')
            } catch {
              setCopy('failed')
              setSource(true)
            }
          }}
        >
          Copy Markdown
        </button>
        <span role="status">
          {copy === 'copied'
            ? 'Copied'
            : copy === 'failed'
              ? 'Could not copy. Select the Markdown above to copy it.'
              : ''}
        </span>
      </div>
    </div>
  )
}
