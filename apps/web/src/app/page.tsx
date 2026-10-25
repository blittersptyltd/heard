'use client'

import { useEffect } from 'react'
import { loadSession } from '@/lib/client/session'
import Link from 'next/link'
import { HeardMark } from '@/components/heard-mark'
import { APP_NAME, APP_TAGLINE } from '@/lib/app'

export default function Landing() {
  useEffect(() => {
    if (loadSession()?.accessToken) window.location.replace('/home')
  }, [])

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-6 p-6 lg:p-8">
      <HeardMark size={72} />
      <h1 className="text-4xl font-semibold tracking-tight">{APP_NAME}</h1>
      <p className="text-lg text-gray-600 dark:text-gray-300">{APP_TAGLINE}</p>
      <div className="flex flex-col gap-4">
        <Link
          href="/signup"
          className="inline-flex h-12 w-full items-center justify-center rounded-lg bg-gray-900 text-base font-medium text-white dark:bg-white dark:text-gray-900"
        >
          Join with an invite
        </Link>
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
