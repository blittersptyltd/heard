'use client'

import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
import { agentsApi } from './agents-api'

export function useSocialPersonas(heard: HeardClient | null) {
  const [result, setResult] = useState<{ client: HeardClient; ids: string[]; error?: string }>()
  useEffect(() => {
    if (!heard) return
    let active = true
    let pending = false
    const load = async () => {
      if (pending) return
      pending = true
      try {
        const { userIds } = await agentsApi.social(heard)
        if (active) setResult({ client: heard, ids: userIds })
      } catch {
        if (active)
          setResult((last) => ({
            client: heard,
            ids: last?.client === heard ? last.ids : [],
            error: 'Social personas could not be loaded.',
          }))
      } finally {
        pending = false
      }
    }

    void load()
    window.addEventListener('focus', load)
    return () => {
      active = false
      window.removeEventListener('focus', load)
    }
  }, [heard])
  return result?.client === heard ? result : undefined
}
