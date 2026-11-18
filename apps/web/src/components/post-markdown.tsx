'use client'

import { Children, createElement, useMemo, type ReactNode } from 'react'
import type { Components } from 'react-markdown'
import type { HeardClient } from '@heard/core'
import { MessageMarkdown } from './message-markdown'
import { MentionText } from './mention-text'

/** Reuse the message renderer, retaining tagged people outside code and links. */
export function PostMarkdown({
  heard,
  text,
  mentions,
}: {
  heard: HeardClient
  text: string
  mentions: string[]
}) {
  const overrides = useMemo(() => {
    if (!mentions.length) return undefined
    const leaf = (tag: string) =>
      function TextBlock({ children }: { children?: ReactNode }) {
        return createElement(
          tag,
          null,
          Children.map(children, (child) =>
            typeof child === 'string' ? (
              <MentionText heard={heard} body={child} mentions={mentions} />
            ) : (
              child
            ),
          ),
        )
      }
    return Object.fromEntries(
      ['p', 'li', 'strong', 'em', 'del', 'th', 'td', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map(
        (tag) => [tag, leaf(tag.startsWith('h') ? 'h3' : tag)],
      ),
    ) as Components
  }, [heard, mentions])
  return <MessageMarkdown text={text} overrides={overrides} />
}
