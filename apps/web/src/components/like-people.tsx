'use client'

import Link from 'next/link'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { localpart, memberDisplayName, type HeardClient } from '@heard/core'
import { Avatar } from './person'

/** Reads only identities already visible in this room; no public index of private likes. */
export function LikePeople({
  heard,
  roomId,
  userIds,
  remoteLikes = 0,
  showZero = false,
}: {
  heard: HeardClient
  roomId: string
  showZero?: boolean
  remoteLikes?: number
  userIds: string[]
}) {
  const ids = [...new Set(userIds)]
  const total = ids.length + remoteLikes
  const id = useId()
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState({ left: 8, top: 8 })
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const visible = open && total > 0
  const room = heard.matrix.getRoom(roomId)

  function keepOpen() {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    setOpen(true)
  }
  function leave() {
    closeTimer.current = setTimeout(() => {
      if (
        !panel.current?.contains(document.activeElement) &&
        document.activeElement !== trigger.current
      )
        setOpen(false)
    }, 180)
  }
  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current)
    },
    [],
  )
  useLayoutEffect(() => {
    if (!visible) return
    function positionPanel() {
      const anchor = trigger.current?.getBoundingClientRect()
      const box = panel.current?.getBoundingClientRect()
      if (!anchor || !box) return
      const viewport = window.visualViewport
      const left = viewport?.offsetLeft ?? 0
      const top = viewport?.offsetTop ?? 0
      const width = viewport?.width ?? window.innerWidth
      const height = viewport?.height ?? window.innerHeight
      setPosition({
        left: Math.max(left + 8, Math.min(anchor.right - box.width, left + width - box.width - 8)),
        top: Math.max(
          top + 8,
          Math.min(
            anchor.top - box.height - 6 >= top + 8
              ? anchor.top - box.height - 6
              : anchor.bottom + 6,
            top + height - box.height - 8,
          ),
        ),
      })
    }
    positionPanel()
    window.addEventListener('resize', positionPanel)
    window.addEventListener('scroll', positionPanel, true)
    window.visualViewport?.addEventListener('resize', positionPanel)
    return () => {
      window.removeEventListener('resize', positionPanel)
      window.removeEventListener('scroll', positionPanel, true)
      window.visualViewport?.removeEventListener('resize', positionPanel)
    }
  }, [visible, total])
  useEffect(() => {
    if (!visible) return
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !trigger.current?.contains(event.target)
      )
        setOpen(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      trigger.current?.focus({ preventScroll: true })
      setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [visible])
  if (!total) return showZero ? <span aria-label="0 likes">0</span> : null
  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-testid="like-count"
        aria-label={`See who liked (${total})`}
        aria-expanded={visible}
        aria-controls={visible ? id : undefined}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse') keepOpen()
        }}
        onPointerLeave={leave}
        onFocus={keepOpen}
        onBlur={leave}
        onClick={keepOpen}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && visible) {
            event.preventDefault()
            panel.current?.querySelector<HTMLAnchorElement>('a')?.focus()
          }
        }}
        className="relative inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full px-2 text-sm underline decoration-current/30 underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {total}
      </button>
      {visible &&
        createPortal(
          <div
            ref={panel}
            id={id}
            role="region"
            aria-label="Liked by"
            style={position}
            onPointerEnter={keepOpen}
            onPointerLeave={leave}
            onFocus={keepOpen}
            onBlur={leave}
            className="fixed z-[100] max-h-[min(24rem,60dvh)] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-2xl border border-gray-200 bg-white p-2 text-gray-950 shadow-xl dark:border-gray-700 dark:bg-gray-900 dark:text-white"
          >
            <div className="flex items-center justify-between pl-2">
              <p className="text-sm font-semibold">Liked by</p>
              <button
                type="button"
                aria-label="Close likes"
                className="min-h-11 min-w-11 rounded-full text-lg"
                onClick={() => {
                  trigger.current?.focus({ preventScroll: true })
                  setOpen(false)
                }}
              >
                ×
              </button>
            </div>
            <ul>
              {ids.map((userId) => {
                const member = room?.getMember(userId)
                const name = (member && memberDisplayName(member)) || localpart(userId)
                const avatar = member?.events.member?.getContent().avatar_url
                return (
                  <li key={userId}>
                    <Link
                      href={`/u/${localpart(userId)}`}
                      className="flex min-h-11 items-center gap-2 rounded-xl p-2 hover:bg-gray-100 focus-visible:bg-gray-100 dark:hover:bg-gray-800 dark:focus-visible:bg-gray-800"
                    >
                      <Avatar
                        heard={heard}
                        userId={userId}
                        mxc={typeof avatar === 'string' ? avatar : null}
                        name={name}
                        size={32}
                      />
                      <span className="min-w-0">
                        <span className="block break-words text-sm font-medium">{name}</span>
                        <span className="block break-all text-xs text-gray-500 dark:text-gray-400">
                          @{localpart(userId)}
                        </span>
                      </span>
                    </Link>
                  </li>
                )
              })}
            </ul>
            {remoteLikes > 0 && (
              <p className="px-2 py-1 text-sm">
                {remoteLikes} {remoteLikes === 1 ? 'like' : 'likes'} from the fediverse
              </p>
            )}
          </div>,
          document.body,
        )}
    </>
  )
}
