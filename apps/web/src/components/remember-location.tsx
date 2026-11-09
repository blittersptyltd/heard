'use client'

import { useEffect, useRef, useSyncExternalStore } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { loadSession, subscribeSession } from '@/lib/client/session'
import { isLegacyAppLaunch, lastLocation, rememberLocation } from '@/lib/client/last-location'

/** Save on navigation, before a mobile OS can suspend or terminate the app. */
export function RememberLocation() {
  const path = usePathname()
  const router = useRouter()
  const session = useSyncExternalStore(subscribeSession, loadSession, () => undefined)
  const initial = useRef(true)
  const restoringFrom = useRef<string | null>(null)

  useEffect(() => {
    if (session === undefined) return
    if (initial.current) {
      initial.current = false
      const navigation = performance.getEntriesByType('navigation')[0] as
        PerformanceNavigationTiming | undefined
      if (
        session?.accessToken &&
        isLegacyAppLaunch({
          path,
          search: window.location.search,
          hash: window.location.hash,
          standalone:
            window.matchMedia('(display-mode: standalone)').matches ||
            (navigator as Navigator & { standalone?: boolean }).standalone === true,
          navigationType: navigation?.type,
          referrer: document.referrer,
        })
      ) {
        const destination = lastLocation(session)
        if (destination !== path) {
          restoringFrom.current = path
          router.replace(destination)
        }
      }
    }
    // Strict Mode or a session update must not save the launch screen over the destination.
    if (restoringFrom.current === path) return
    restoringFrom.current = null
    if (session?.accessToken) rememberLocation(session, path)
  }, [path, router, session])

  return null
}
