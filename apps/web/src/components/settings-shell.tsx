'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import type { HeardClient } from '@heard/core'
import { AppHeader } from './app-header'
import { HeardMark } from './heard-mark'
import { WorkspaceLayout, type WorkspaceSection } from './workspace-layout'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'

export function SettingsShell({
  heard,
  title,
  intro,
  active,
  children,
  leading,
  sections,
  navLabel,
}: {
  heard: HeardClient | null
  title: ReactNode
  intro?: string
  active?: string
  children: ReactNode
  leading?: ReactNode
  sections?: WorkspaceSection[]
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
      sections={sections}
      navLabel={navLabel}
      header={
        heard ? (
          <AppHeader heard={heard} profile={profile} />
        ) : (
          <header className="app-header">
            <Link href="/home" className="flex items-center gap-2 font-semibold">
              <HeardMark size={24} />
              heard
            </Link>
            <Link href="/login" className="ml-auto rounded-full px-4 py-3">
              Log in
            </Link>
          </header>
        )
      }
    >
      {children}
    </WorkspaceLayout>
  )
}
