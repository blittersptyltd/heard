'use client'

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface PageOption {
  id: string
  label: string
  icon?: ReactNode
  /** A boolean makes this a checked menu option rather than an action. */
  checked?: boolean
  disabled?: boolean
  description?: string
  onSelect: () => void
}

export function PageOptionsMenu({
  options,
  label = 'Page options',
  triggerContent,
  triggerClassName,
  disabled,
  pressed,
}: {
  options: PageOption[]
  label?: string
  triggerContent?: ReactNode
  triggerClassName?: string
  disabled?: boolean
  pressed?: boolean
}) {
  const menuId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const lastOnOpen = useRef(false)
  const [position, setPosition] = useState<{
    top: number
    left: number
    width: number
    height: number
    portalRoot: Element
    dark: boolean
  } | null>(null)
  const active = options.some((option) => option.checked)
  const open = !!position

  function close(restore = true) {
    setPosition(null)
    if (restore) trigger.current?.focus()
  }

  function show(last = false) {
    const button = trigger.current
    if (!button) return
    const rect = button.getBoundingClientRect()
    const width = Math.min(288, document.documentElement.clientWidth - 24)
    const height = Math.min(options.length * 52 + 18, window.innerHeight - 24)
    const top =
      rect.bottom + height + 20 <= window.innerHeight
        ? rect.bottom + 8
        : Math.max(12, rect.top - height - 8)
    lastOnOpen.current = last
    setPosition({
      top,
      width,
      portalRoot: button.closest('dialog, [role="dialog"]') ?? document.body,
      left: Math.max(
        12,
        Math.min(rect.right - width, document.documentElement.clientWidth - width - 12),
      ),
      height: window.innerHeight - top - 12,
      dark: !!button.closest('.dark'),
    })
  }

  useEffect(() => {
    if (!open) return
    const items = panel.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')
    items?.[lastOnOpen.current ? items.length - 1 : 0]?.focus()
    const anchor = trigger.current?.getBoundingClientRect()
    const outside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) setPosition(null)
    }
    const resize = () => {
      setPosition(null)
      trigger.current?.focus()
    }
    const scroll = (event: Event) => {
      if (panel.current?.contains(event.target as Node)) return
      // A scroll into view can deliver its final event just after the menu opens.
      const rect = trigger.current?.getBoundingClientRect()
      if (anchor?.top !== rect?.top || anchor?.left !== rect?.left) setPosition(null)
    }
    document.addEventListener('scroll', scroll, true)
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('scroll', scroll, true)
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', resize)
    }
  }, [open])

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (event.key === 'Tab') {
      // Restore the trigger before the browser advances through the header.
      close()
      return
    }
    const items = Array.from(
      panel.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? [],
    )
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    let next: number | undefined
    if (event.key === 'ArrowDown') next = (current + 1) % items.length
    if (event.key === 'ArrowUp') next = (current - 1 + items.length) % items.length
    if (event.key === 'Home') next = 0
    if (event.key === 'End') next = items.length - 1
    if (next !== undefined) {
      event.preventDefault()
      items[next]?.focus()
    }
  }

  if (!options.length) return null
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={triggerClassName ?? 'profile-post-action page-options-trigger'}
        disabled={disabled}
        aria-pressed={pressed}
        aria-label={active ? label + ', filters active' : label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-swipe-ignore=""
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            show(event.key === 'ArrowUp')
          }
        }}
      >
        {triggerContent ?? (
          <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.7" />
            <circle cx="12" cy="12" r="1.7" />
            <circle cx="19" cy="12" r="1.7" />
          </svg>
        )}
        {active && <span className="page-options-active" aria-hidden="true" />}
      </button>
      {position &&
        createPortal(
          <div className={position.dark ? 'contents dark' : 'contents'}>
            <div
              ref={panel}
              id={menuId}
              role="menu"
              aria-label={label}
              className="page-options-menu"
              data-swipe-ignore=""
              style={{
                top: position.top,
                left: position.left,
                width: position.width,
                maxHeight: position.height,
              }}
              onKeyDown={navigate}
            >
              {options.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  tabIndex={-1}
                  role={typeof option.checked === 'boolean' ? 'menuitemcheckbox' : 'menuitem'}
                  aria-disabled={option.disabled || undefined}
                  className={option.disabled ? 'opacity-50' : undefined}
                  aria-checked={typeof option.checked === 'boolean' ? option.checked : undefined}
                  onClick={() => {
                    if (option.disabled) return
                    close()
                    option.onSelect()
                  }}
                >
                  {option.icon && (
                    <span className="page-option-icon" aria-hidden="true">
                      {option.icon}
                    </span>
                  )}
                  <span>
                    {option.label}
                    {option.description && (
                      <small className="block text-xs">{option.description}</small>
                    )}
                  </span>
                  {option.checked && (
                    <span className="page-option-check" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>,
          position.portalRoot,
        )}
    </>
  )
}
