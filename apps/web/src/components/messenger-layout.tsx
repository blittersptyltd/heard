'use client'

import { useEffect, useRef, type ReactNode, type Ref } from 'react'

/**
 * Messages frame: the app header (main navigation) on top, then the conversation list beside
 * the selected conversation. Pages render the thread `<main>` and, when open, the profile
 * `<aside>` as children so the three landmarks are siblings. On phones only one screen shows:
 * the list at /messages, the chat at /messages/[roomId].
 */
export function MessengerLayout({
  header,
  list,
  view,
  children,
}: {
  header: ReactNode
  list: ReactNode
  view: 'list' | 'chat'
  children: ReactNode
}) {
  const shell = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (view !== 'chat') return
    const viewport = window.visualViewport
    let frame = 0
    const resize = () => {
      const timeline = shell.current?.querySelector<HTMLOListElement>('.chat-messages')
      const atBottom =
        timeline && timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 80

      shell.current?.style.setProperty(
        '--chat-viewport-height',
        `${viewport?.height ?? innerHeight}px`,
      )
      shell.current?.style.setProperty('--chat-viewport-top', `${viewport?.offsetTop ?? 0}px`)
      // iOS retains the home-indicator safe area while its keyboard already occupies that space.
      if (shell.current)
        shell.current.dataset.keyboard = String(
          document.documentElement.clientHeight - (viewport?.height ?? innerHeight) > 150,
        )
      if (atBottom) {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
          if (timeline.isConnected) timeline.scrollTop = timeline.scrollHeight
        })
      }
    }
    resize()
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    return () => {
      cancelAnimationFrame(frame)
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
    }
  }, [view])
  return (
    <div ref={shell} className="messenger-shell" data-view={view}>
      <a href="#workspace-content" className="workspace-skip">
        Skip to content
      </a>
      {header}
      <div className="messenger-grid">
        <nav aria-label="Conversations" className="messenger-list" data-testid="messenger-list">
          {list}
        </nav>
        {children}
      </div>
    </div>
  )
}

/** The middle column: a conversation, or the empty "Select a conversation" state. */
export function MessengerThread({
  header,
  children,
  ref,
}: {
  header?: ReactNode
  children: ReactNode
  /** Phones: the swipe-left-for-profile gesture listens here. */
  ref?: Ref<HTMLElement>
}) {
  return (
    <main ref={ref} id="workspace-content" tabIndex={-1} className="messenger-thread">
      {header ? <header className="messenger-thread-header">{header}</header> : null}
      <div className="messenger-thread-body">{children}</div>
    </main>
  )
}

export function MessengerEmpty() {
  return (
    <MessengerThread>
      <div className="messenger-empty" data-testid="messenger-empty">
        <p className="text-lg font-medium">Select a conversation</p>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          Choose someone on the left to read and reply.
        </p>
      </div>
    </MessengerThread>
  )
}

/**
 * The profile column (desktop), drawer (tablet) or full-screen panel (phone). The heading
 * takes focus when it opens so screen readers land on it.
 */
export function MessengerPanel({
  id,
  open,
  onClose,
  children,
  label = 'Profile',
}: {
  id: string
  open: boolean
  onClose: () => void
  children: ReactNode
  /** The landmark's name: "Profile" for a DM, "Group" for a group chat. */
  label?: string
}) {
  if (!open) return null
  return (
    <>
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        className="messenger-panel-backdrop"
        onClick={onClose}
      />
      <aside id={id} aria-label={label} className="messenger-panel" data-testid="profile-panel">
        {children}
      </aside>
    </>
  )
}
