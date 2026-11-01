'use client'

import { useEffect } from 'react'
import { bundledBuild, isStale, reloadAllowed } from '@/lib/build-id'

/** Something unsaved is on screen: an open dialog or a focused field. Never reload then. */
function busy(): boolean {
  if (document.querySelector('dialog[open], [role="dialog"]')) return true
  const active = document.activeElement
  return Boolean(active && active.matches('input, textarea, select, [contenteditable="true"]'))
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
  useEffect(() => {
    const bundled = bundledBuild()
    let checking = false
    async function check() {
      if (!bundled || checking || busy()) return
      checking = true
      try {
        const res = await fetch(`/api/version?t=${Date.now()}`, { cache: 'no-store' })
        const { build } = (await res.json()) as { build?: string }
        if (isStale(bundled, build) && !busy()) reloadOnce()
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
    void check()
    return () => {
      window.removeEventListener('pageshow', onShow)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return null
}
