import type { ComponentType, ReactNode } from 'react'
import type { HeardClient } from '@heard/core'
import type { PersonaSettingsGroup } from '@/lib/client/persona-settings'

export interface ProfileExtension {
  OwnSettings: ComponentType<{ heard: HeardClient; onLinkedChange: (linked: boolean) => void }>
  AgentSettings: ComponentType<{
    group: PersonaSettingsGroup
    owner: string
    renderProfile: (target: { userId: string; name: string }) => ReactNode
  }>
  managedDescription: string
  watch: (heard: HeardClient) => () => void
  destinationAfterLogin: () => string
}
