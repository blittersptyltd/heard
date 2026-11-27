'use client'

import { useEffect, useState } from 'react'
import { bundledBuild, isStale, reloadAllowed } from '@/lib/build-id'

/** Preserve open dialogs and drafts while allowing an empty chat composer to update. */
function busy(): boolean {
  if (document.querySelector('dialog[open], [role="dialog"]')) return true
  const active = document.activeElement
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)
    return active.value.length > 0 || active.type === 'file'
  return Boolean(active && active.matches('select, [contenteditable="true"]'))
}

const RELOADED_AT = 'heard.freshBuild.reloadedAt'

/** Reload, at most once a minute, so a deploy still settling can never cause a reload loop. */
function reloadOnce(now = Date.now()): void {
  try {
    if (!reloadAllowed(Number(sessionStorage.getItem(RELOADED_AT) ?? 0), now)) return
    sessionStorage.setItem(RELOADED_AT, String(now))
  } catch {
    // No storage (private mode): still reload; the version check needs a real change to fire.
  }
  window.location.reload()
}

/**
 * Keeps an open app on the current build.
 * - A page restored from the back/forward cache (the iOS edge swipe goes back to these) is a
 *   frozen copy of an earlier visit: reload it straight away. App pages are sent with
 *   Cache-Control: no-store so browsers should not keep them there at all; this is the backstop.
 * - On start, on return to the foreground and on focus, ask which build is live (bypassing every
 *   cache) and reload if this page is older, unless something unsaved is on screen.
 */
export function FreshBuild() {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    const bundled = bundledBuild()
    let checking = false
    async function check() {
      if (!bundled || checking) return
      checking = true
      try {
        const res = await fetch(`/api/version?t=${Date.now()}`, { cache: 'no-store' })
        const { build } = (await res.json()) as { build?: string }
        if (isStale(bundled, build)) {
          setAvailable(true)
          if (!busy()) reloadOnce()
        }
      } catch {
        // Offline or mid-deploy: try again next time.
      } finally {
        checking = false
      }
    }
    const onShow = (event: PageTransitionEvent) => {
      // A fresh load can't loop back here, so no guard is needed.
      if (event.persisted) window.location.reload()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check()
    }
    const onFocus = () => void check()
    window.addEventListener('pageshow', onShow)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void check()
    }, 60_000)
    void check()
    return () => {
      clearInterval(timer)
      window.removeEventListener('pageshow', onShow)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return available ? <UpdateAvailable onReload={() => window.location.reload()} /> : null
}

export function UpdateAvailable({ onReload }: { onReload: () => void }) {
  return (
    <aside
      role="status"
      className="fixed left-3 right-3 top-3 z-[100] mx-auto flex max-w-md flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-background px-4 py-2 text-sm text-foreground shadow-lg"
    >
      <span className="min-w-32 flex-1">A Heard update is ready.</span>
      <button
        type="button"
        className="min-h-11 shrink-0 rounded-full border border-border px-4 font-medium"
        onClick={onReload}
      >
        Reload
      </button>
    </aside>
  )
}
