'use client'

import { useEffect, useLayoutEffect, useRef, type ReactNode, type Ref } from 'react'
import type { ConversationPosition } from '@/lib/client/chat-drafts'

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

/** Compact mobile metadata; desktop keeps connection status beside the participant name. */
export function MessengerMobileSummary({
  role,
  connectionStatus,
}: {
  role?: ReactNode
  connectionStatus?: ReactNode
}) {
  if (!role && !connectionStatus) return null
  return (
    <div
      data-testid="mobile-chat-summary"
      className="flex shrink-0 items-center gap-2 px-3 py-1 md:hidden"
    >
      {role ? <div className="min-w-0">{role}</div> : null}
      {connectionStatus}
    </div>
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

/** Follow initial/late layout until the reader deliberately navigates older messages. */
export function useConversationScroll(
  roomId: string,
  saved?: { current: ConversationPosition | null },
  ready = true,
) {
  const timeline = useRef<HTMLOListElement>(null)
  const following = useRef(true)
  const previousRoom = useRef<string | null>(null)
  const restoring = useRef(false)
  const readyRef = useRef(ready)
  useLayoutEffect(() => {
    readyRef.current = ready
    if (previousRoom.current !== roomId) {
      previousRoom.current = roomId
      const linkedEvent = new URLSearchParams(window.location.search).has('event')
      following.current = !linkedEvent && (saved?.current?.following ?? true)
      restoring.current = !linkedEvent && !!saved?.current && !following.current
    }
    if (restoring.current && ready && timeline.current) {
      const element = timeline.current
      const position = saved?.current
      const anchor = Array.from(element.children).find((child) => child.id === position?.anchor)
      element.scrollTop = anchor
        ? element.scrollTop +
          anchor.getBoundingClientRect().top -
          element.getBoundingClientRect().top -
          (position?.offset ?? 0)
        : (position?.top ?? 0)
      restoring.current = false
    }
    if (following.current && timeline.current)
      timeline.current.scrollTop = timeline.current.scrollHeight
  })
  // Capture before React detaches the list, including route changes with no final scroll event.
  useLayoutEffect(() => {
    const element = timeline.current
    return () => {
      if (!element || !saved || restoring.current || !readyRef.current) return
      const top = element.getBoundingClientRect().top
      const anchor = Array.from(element.children).find(
        (child) => child.id && child.getBoundingClientRect().bottom > top,
      )
      saved.current = {
        top: element.scrollTop,
        following: following.current,
        anchor: anchor?.id,
        offset: anchor ? anchor.getBoundingClientRect().top - top : undefined,
      }
    }
  }, [roomId, saved])
  useEffect(() => {
    const element = timeline.current
    if (!element) return
    let frame = 0
    let scrollbarTimer: ReturnType<typeof setTimeout> | undefined
    const pin = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (following.current) element.scrollTop = element.scrollHeight
      })
    }
    const resize = new ResizeObserver(pin)
    const observe = () => {
      resize.disconnect()
      resize.observe(element)
      for (const child of element.children) resize.observe(child)
      pin()
    }
    const mutations = new MutationObserver(observe)
    mutations.observe(element, { childList: true, subtree: true, characterData: true })
    observe()
    const wheel = (event: WheelEvent) => {
      if (event.deltaY < 0) following.current = false
    }
    const touch = () => {
      following.current = false
    }
    const key = (event: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key))
        following.current = false
    }
    const pointer = (event: PointerEvent) => {
      // Dragging the scrollbar is reader navigation; clicking a message is not.
      if (event.clientX >= element.getBoundingClientRect().right - 16) following.current = false
    }
    const scroll = () => {
      element.dataset.scrolling = 'true'
      clearTimeout(scrollbarTimer)
      scrollbarTimer = setTimeout(() => {
        delete element.dataset.scrolling
      }, 900)
      if (
        !restoring.current &&
        readyRef.current &&
        !following.current &&
        element.scrollHeight - element.scrollTop - element.clientHeight < 8
      )
        following.current = true
    }
    element.addEventListener('wheel', wheel, { passive: true })
    element.addEventListener('touchmove', touch, { passive: true })
    element.addEventListener('keydown', key)
    element.addEventListener('pointerdown', pointer)
    element.addEventListener('scroll', scroll, { passive: true })
    return () => {
      clearTimeout(scrollbarTimer)
      delete element.dataset.scrolling
      cancelAnimationFrame(frame)
      resize.disconnect()
      mutations.disconnect()
      element.removeEventListener('wheel', wheel)
      element.removeEventListener('touchmove', touch)
      element.removeEventListener('keydown', key)
      element.removeEventListener('pointerdown', pointer)
      element.removeEventListener('scroll', scroll)
    }
  }, [roomId])
  return { timeline, following }
}
