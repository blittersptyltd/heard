'use client'

import { useEffect, useState, type ReactNode } from 'react'
import type { HeardClient } from '@heard/core'
import { AppHeader } from './app-header'
import { WorkspaceLayout, type WorkspaceSection } from './workspace-layout'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'

export function SettingsShell({
  heard,
  title,
  intro,
  active,
  children,
  leading,
  closeHref,
  sections,
  navLabel,
  sectionView,
}: {
  heard: HeardClient | null
  title: ReactNode
  intro?: string
  active?: string
  children: ReactNode
  leading?: ReactNode
  closeHref?: string
  sections?: WorkspaceSection[]
  sectionView?: boolean
  navLabel?: string
}) {
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  useEffect(() => {
    if (!heard) return
    let active = true
    async function load() {
      try {
        const value = await loadOwnProfile(heard!)
        if (active) setProfile(value)
      } catch {
        /* Header stays usable while the profile is unavailable. */
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard])
  return (
    <WorkspaceLayout
      title={title}
      intro={intro}
      active={active}
      leading={leading}
      closeHref={closeHref}
      sections={sections}
      navLabel={navLabel}
      sectionView={sectionView}
      header={<AppHeader heard={heard} profile={profile} />}
    >
      {children}
    </WorkspaceLayout>
  )
}
