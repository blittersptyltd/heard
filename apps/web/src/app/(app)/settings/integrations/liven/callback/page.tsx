'use client'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { livenAccount, pendingLiven } from '@/lib/client/liven-account'
export default function Callback() {
  const once = useRef(false),
    router = useRouter(),
    [error, setError] = useState('')
  useEffect(() => {
    if (once.current) return
    once.current = true
    const params = new URLSearchParams(location.search),
      state = sessionStorage.getItem(pendingLiven)
    sessionStorage.removeItem(pendingLiven)
    history.replaceState(null, '', location.pathname)
    if (
      !state ||
      params.get('state') !== state ||
      params.get('iss') !== 'https://livenme.app' ||
      !params.get('code')
    ) {
      setError('The connection was cancelled or expired.')
      return
    }
    livenAccount({ action: 'finish', state, code: params.get('code') })
      .then(() => router.replace('/settings/integrations'))
      .catch((e) => setError(e.message))
  }, [router])
  return (
    <main className="mx-auto max-w-md p-6">
      <h1>Connect Liven</h1>
      {error ? (
        <>
          <p role="alert">{error}</p>
          <Link href="/settings/integrations">Back to integrations</Link>
        </>
      ) : (
        <p role="status">Connecting your account…</p>
      )}
    </main>
  )
}
