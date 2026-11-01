'use client'

import { useEffect } from 'react'
import { bundledBuild, isStale } from '@/lib/build-id'

/** Something unsaved is on screen: an open dialog or a focused field. Never reload then. */
function busy(): boolean {
  if (document.querySelector('dialog[open], [role="dialog"]')) return true
  const active = document.activeElement
  return Boolean(active && active.matches('input, textarea, select, [contenteditable="true"]'))
}

/**
 * Keeps an open app on the current build. iOS restores pages from its back/forward cache (a
 * swipe from the screen edge goes back to them), and a home screen app can stay open across
 * deploys; both can show an old interface. On such a restore, or when the app comes back to the
 * foreground, ask which build is live and reload if this page is older.
 */
export function FreshBuild() {
  useEffect(() => {
    const bundled = bundledBuild()
    if (!bundled) return
    let checking = false
    async function check() {
      if (checking || busy()) return
      checking = true
      try {
        const res = await fetch('/api/version', { cache: 'no-store' })
        const { build } = (await res.json()) as { build?: string }
        if (isStale(bundled, build) && !busy()) window.location.reload()
      } catch {
        // Offline or mid-deploy: try again next time.
      } finally {
        checking = false
      }
    }
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) void check()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check()
    }
    window.addEventListener('pageshow', onShow)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('pageshow', onShow)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return null
}
