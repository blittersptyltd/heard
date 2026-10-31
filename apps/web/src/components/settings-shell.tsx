'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import type { HeardClient } from '@heard/core'
import { AppHeader } from './app-header'
import { HeardMark } from './heard-mark'
import {
  ADMIN_SECTION,
  SETTINGS_SECTIONS,
  WorkspaceLayout,
  type WorkspaceSection,
} from './workspace-layout'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { operatorRequest } from '@/lib/client/operator-api'

/** Whether each account is a heard operator, asked once per page load. */
const operators = new Map<string, Promise<boolean>>()
function isOperator(heard: HeardClient): Promise<boolean> {
  let known = operators.get(heard.userId)
  if (!known) {
    known = operatorRequest<{ operator: boolean }>(heard, undefined, true)
      .then((result) => result.operator === true)
      .catch(() => false)
    operators.set(heard.userId, known)
  }
  return known
}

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
  const [operator, setOperator] = useState(false)
  // The account Settings nav gains heard admin for operators (it used to be an overview card).
  const accountNav = !sections && Boolean(active)
  useEffect(() => {
    if (!heard || !accountNav) return
    let current = true
    void isOperator(heard).then((value) => current && setOperator(value))
    return () => {
      current = false
    }
  }, [heard, accountNav])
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
      sections={
        sections ?? (accountNav && operator ? [...SETTINGS_SECTIONS, ADMIN_SECTION] : undefined)
      }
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
