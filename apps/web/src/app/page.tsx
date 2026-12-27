'use client'

import Image from 'next/image'
import type { OwnerSite } from '@/lib/server/owner-site'
import { useEffect, useState } from 'react'
import { loadSession } from '@/lib/client/session'
import { lastLocation } from '@/lib/client/last-location'
import Link from 'next/link'
import { HeardMark } from '@/components/heard-mark'
import { APP_NAME, APP_TAGLINE } from '@/lib/app'

export default function Landing() {
  const [site, setSite] = useState<OwnerSite | null>(null)
  useEffect(() => {
    void fetch('/api/operator/local')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => setSite(data?.site ?? null))
      .catch(() => {})
    const session = loadSession()
    if (session?.accessToken) window.location.replace(lastLocation(session))
  }, [])

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-6 p-6 lg:p-8">
      {site?.logo ? (
        <Image unoptimized src={site.logo} width={72} height={72} className="rounded-full" alt="" />
      ) : (
        <HeardMark size={72} />
      )}
      <h1 className="text-4xl font-semibold tracking-tight break-words">
        {site?.name || APP_NAME}
      </h1>
      <p className="text-lg text-gray-600 dark:text-gray-300">{site?.description || APP_TAGLINE}</p>
      <div className="flex flex-col gap-4">
        {site?.requests === false ? (
          <p>Membership is by direct invitation.</p>
        ) : (
          <Link
            href="/signup"
            className="heard-glass-action inline-flex h-12 w-full items-center justify-center text-base font-medium"
          >
            Request an invite
          </Link>
        )}
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Already have an account?{' '}
          <Link href="/login" className="underline">
            Log in
          </Link>
        </p>
      </div>
    </main>
  )
}
