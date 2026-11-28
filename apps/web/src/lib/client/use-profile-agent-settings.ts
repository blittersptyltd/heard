'use client'

import { useEffect, useState } from 'react'
import { isPersonaUserId, type HeardClient } from '@heard/core'
import { isAssistantAccount } from '@/lib/agent-role'
import { assistantPermissionsHref } from '@/lib/assistant-links'
import { agentsApi } from './agents-api'
import { personaSettingsDirectory } from './persona-settings'
import { useHarnessDirectory } from './use-harness-directory'
import { useSocialPersonas } from './use-social-personas'

export function useProfileAgentSettingsHref(heard: HeardClient | null, userId: string) {
  const reports = useHarnessDirectory(heard)
  const persona = isPersonaUserId(userId)
  const social = useSocialPersonas(persona ? heard : null)
  const [assistant, setAssistant] = useState<{ client: HeardClient; userId: string } | null>(null)

  useEffect(() => {
    if (!heard || !isAssistantAccount(userId)) return
    let active = true
    agentsApi.list(heard).then(
      ({ agents }) => {
        const owned = agents.some(
          (a) => a.userId === userId && a.ownerUserId === heard.userId && !a.revokedAt,
        )
        if (active) setAssistant(owned ? { client: heard, userId } : null)
      },
      () => {
        if (active) setAssistant(null)
      },
    )
    return () => {
      active = false
      setAssistant(null)
    }
  }, [heard, userId])

  if (!heard) return undefined
  if (persona) {
    const group = personaSettingsDirectory(heard, social?.ids, reports).find(userId)
    return group
      ? assistantPermissionsHref(isPersonaUserId(group.id) ? group.id : group.social!.userId)
      : undefined
  }
  if (assistant?.client !== heard || assistant.userId !== userId) return undefined
  const group = personaSettingsDirectory(heard, social?.ids, reports).find(userId)
  return assistantPermissionsHref(group?.social?.userId ?? userId)
}
