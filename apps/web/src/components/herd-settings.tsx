'use client'

import { useSyncExternalStore } from 'react'
import type { WorkspaceSection } from './workspace-layout'

/** One part of Herd settings: its in-page anchor and nav label. */
export interface HerdSettingsPart {
  id: string
  label: string
}

/**
 * What a member's Herd settings contain, in page order. The creator manages discovery, the herd
 * profile and the rules; admins invite and handle requests; everyone sees agents and members and
 * can leave; only the creator can delete.
 */
export function herdSettingsParts({
  isCreator,
  isAdmin,
  canDelete,
  requests = 0,
  banned = 0,
}: {
  isCreator: boolean
  isAdmin: boolean
  canDelete: boolean
  requests?: number
  banned?: number
}): HerdSettingsPart[] {
  const parts: (HerdSettingsPart | false)[] = [
    isCreator && { id: 'herd-details', label: 'Discovery and privacy' },
    isAdmin && !isCreator && { id: 'herd-details', label: 'Herd name' },
    isCreator && { id: 'herd-profile', label: 'Herd profile' },
    isCreator && { id: 'herd-rules', label: 'Herd rules' },
    isAdmin && { id: 'herd-invite', label: 'Invitations' },
    { id: 'herd-agents', label: 'Agents' },
    isAdmin && requests > 0 && { id: 'herd-requests', label: `Requests (${requests})` },
    { id: 'herd-members', label: 'Members' },
    isAdmin && banned > 0 && { id: 'herd-banned', label: 'Banned' },
    { id: 'herd-leave', label: 'Leave herd' },
    canDelete && { id: 'herd-delete', label: 'Delete herd' },
  ]
  return parts.filter((part): part is HerdSettingsPart => part !== false)
}

/**
 * Section nav for Herd settings, same frame as account Settings. The nav is the only way between
 * sections: the page doesn't repeat it as cards at the top.
 */
export function herdSettingsNav(parts: HerdSettingsPart[]): WorkspaceSection[] {
  return parts.map((part) => ({
    href: `#${part.id}`,
    label: part.label,
    testId: `herd-settings-nav-${part.id}`,
  }))
}

/** Which nav item is current: the section in the URL hash, else the first section. */
export function activeHerdSection(parts: HerdSettingsPart[], hash: string): string | undefined {
  const id = hash.replace(/^#/, '')
  const part = parts.find((p) => p.id === id) ?? parts[0]
  return part ? `#${part.id}` : undefined
}

function subscribeHash(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

/** The URL hash, kept current as in-page nav links are used. */
export function useLocationHash(): string {
  return useSyncExternalStore(
    subscribeHash,
    () => window.location.hash,
    () => '',
  )
}
