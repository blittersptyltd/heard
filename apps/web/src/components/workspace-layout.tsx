'use client'

import { CloseIconLink } from './close-icon-button'
import Link from 'next/link'
import { createContext, useContext, useEffect, useState, useRef, type ReactNode } from 'react'

const VisibleSection = createContext<string | undefined>(undefined)

export interface WorkspaceSection {
  href: string
  label: string
  testId?: string
}

/**
 * The account Settings pages. This nav is the only navigation between them: pages don't repeat it
 * as cards at the top.
 */
export const SETTINGS_SECTIONS: WorkspaceSection[] = [
  { href: '/settings', label: 'Overview', testId: 'overview-link' },
  { href: '/settings/profile', label: 'Profile', testId: 'profile-link' },
  { href: '/notifications', label: 'Notifications', testId: 'notifications-link' },
  { href: '/connections', label: 'Connections', testId: 'connections-link' },
  { href: '/settings/integrations', label: 'Integrations', testId: 'integrations-link' },
  { href: '/settings/devices', label: 'Devices', testId: 'devices-link' },
  { href: '/agents', label: 'Agents', testId: 'connect-agent-link' },
  { href: '/security', label: 'Security', testId: 'security-link' },
  { href: '/settings/data', label: 'Your data', testId: 'data-link' },
  { href: '/settings/host-your-own', label: 'Host your own', testId: 'host-your-own-link' },
]

/** Presentational page frame: stories and real pages share the same layout. */
export function WorkspaceLayout({
  title,
  intro,
  header,
  active,
  children,
  leading,
  closeHref,
  sections = SETTINGS_SECTIONS,
  navLabel = 'Settings',
  sectionView = false,
}: {
  title: ReactNode
  intro?: string
  header: ReactNode
  active?: string
  children: ReactNode
  leading?: ReactNode
  closeHref?: string
  /**
   * Section nav; defaults to the account settings pages. `#id` links jump within the page. The
   * nav shows when `active` is set or custom sections are given.
   */
  sections?: WorkspaceSection[]
  navLabel?: string
  /** Show one section while retaining the other forms and their unsaved values. */
  sectionView?: boolean
}) {
  const nav = Boolean(active) || sections !== SETTINGS_SECTIONS
  const [isOwner, setIsOwner] = useState(false)
  useEffect(() => {
    if (nav && sections === SETTINGS_SECTIONS)
      void fetch('/api/operator/local')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => setIsOwner(data?.owner === true))
        .catch(() => {})
  }, [nav, sections])
  const navigation = useRef<HTMLElement>(null)
  useEffect(() => {
    const element = navigation.current
    const current = element?.querySelector<HTMLElement>('[aria-current]')
    if (!element || !current || element.scrollWidth <= element.clientWidth) return
    const bounds = element.getBoundingClientRect()
    const item = current.getBoundingClientRect()
    if (item.left < bounds.left) element.scrollLeft += item.left - bounds.left
    else if (item.right > bounds.right) element.scrollLeft += item.right - bounds.right
  }, [active])
  return (
    <div
      className={`workspace-shell${nav ? ' account-settings-workspace' : ''}${nav && sections === SETTINGS_SECTIONS ? ' settings-page' : ''}${sectionView ? ' workspace-section-view' : ''}`}
    >
      <a
        href="#workspace-content"
        className="workspace-skip"
        onClick={
          sectionView
            ? (event) => {
                event.preventDefault()
                document.getElementById('workspace-content')?.focus()
              }
            : undefined
        }
      >
        Skip to content
      </a>
      {header}
      <div className={`workspace-grid ${nav ? '' : 'workspace-grid-single'}`}>
        {nav && (
          <nav ref={navigation} aria-label={`${navLabel} sections`} className="workspace-sections">
            <p className="workspace-nav-label">{navLabel}</p>
            <div>
              {sections.map((section) =>
                section.href.startsWith('#') ? (
                  <a
                    key={section.href}
                    href={section.href}
                    onClick={
                      sectionView
                        ? (event) => {
                            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
                              return
                            event.preventDefault()
                            if (window.location.hash !== section.href) {
                              window.history.pushState(null, '', section.href)
                              window.dispatchEvent(new HashChangeEvent('hashchange'))
                            }
                            document
                              .getElementById('workspace-content')
                              ?.focus({ preventScroll: true })
                            window.scrollTo({ top: 0, behavior: 'instant' })
                          }
                        : undefined
                    }
                    data-testid={section.testId}
                    aria-current={active === section.href ? 'location' : undefined}
                  >
                    {section.label}
                  </a>
                ) : (
                  <Link
                    key={section.href}
                    href={section.href}
                    data-testid={section.testId}
                    aria-current={active === section.href ? 'page' : undefined}
                  >
                    {section.label}
                  </Link>
                ),
              )}
              {sections === SETTINGS_SECTIONS && isOwner && (
                <a href="/server-admin">Server administration</a>
              )}
            </div>
          </nav>
        )}
        <main id="workspace-content" tabIndex={-1} className="workspace-content">
          {leading}
          <header
            className={
              closeHref
                ? 'workspace-title grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3'
                : 'workspace-title'
            }
          >
            <h1 className={closeHref ? 'wrap-anywhere' : undefined}>{title}</h1>
            {closeHref && <CloseIconLink href={closeHref} label="Close settings" />}
            {intro && <p>{intro}</p>}
          </header>
          <VisibleSection.Provider value={sectionView ? active?.replace(/^#/, '') : undefined}>
            <div className="workspace-body">{children}</div>
          </VisibleSection.Provider>
        </main>
      </div>
    </div>
  )
}

export function SettingsSection({
  title,
  description,
  children,
  id,
  layout = 'stack',
  tone,
  action,
}: {
  title: ReactNode
  description?: string
  children: ReactNode
  layout?: 'stack' | 'split'
  tone?: 'danger'
  action?: ReactNode
  /** Anchor for in-page section nav. */
  id?: string
}) {
  const visible = useContext(VisibleSection)
  return (
    <section
      className={`settings-section settings-section-${layout}${tone ? ` settings-section-${tone}` : ''}`}
      id={id}
      hidden={!!visible && !!id && visible !== id}
    >
      <header className="settings-section-heading">
        <div>
          <h2>{title}</h2>
          {description && <p className="settings-description">{description}</p>}
        </div>
        {action}
      </header>
      <div className="settings-section-body">{children}</div>
    </section>
  )
}
