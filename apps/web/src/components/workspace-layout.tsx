import Link from 'next/link'
import type { ReactNode } from 'react'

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
  { href: '/settings/devices', label: 'Devices', testId: 'devices-link' },
  { href: '/agents', label: 'Connect an agent', testId: 'connect-agent-link' },
  { href: '/settings/agents', label: 'Your assistants', testId: 'agents-link' },
  { href: '/security', label: 'Security', testId: 'security-link' },
  { href: '/settings/data', label: 'Your data', testId: 'data-link' },
]

/** Presentational page frame: stories and real pages share the same layout. */
export function WorkspaceLayout({
  title,
  intro,
  header,
  active,
  children,
  leading,
  sections = SETTINGS_SECTIONS,
  navLabel = 'Settings',
}: {
  title: ReactNode
  intro?: string
  header: ReactNode
  active?: string
  children: ReactNode
  leading?: ReactNode
  /**
   * Section nav; defaults to the account settings pages. `#id` links jump within the page. The
   * nav shows when `active` is set or custom sections are given.
   */
  sections?: WorkspaceSection[]
  navLabel?: string
}) {
  const nav = Boolean(active) || sections !== SETTINGS_SECTIONS
  return (
    <div
      className={`workspace-shell${nav && sections === SETTINGS_SECTIONS ? ' account-settings-workspace' : ''}`}
    >
      <a href="#workspace-content" className="workspace-skip">
        Skip to content
      </a>
      {header}
      <div className={`workspace-grid ${nav ? '' : 'workspace-grid-single'}`}>
        {nav && (
          <nav aria-label={`${navLabel} sections`} className="workspace-sections">
            <p className="workspace-nav-label">{navLabel}</p>
            <div>
              {sections.map((section) =>
                section.href.startsWith('#') ? (
                  <a
                    key={section.href}
                    href={section.href}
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
            </div>
          </nav>
        )}
        <main id="workspace-content" tabIndex={-1} className="workspace-content">
          {leading}
          <header className="workspace-title">
            <h1>{title}</h1>
            {intro && <p>{intro}</p>}
          </header>
          <div className="workspace-body">{children}</div>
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
}: {
  title: ReactNode
  description?: string
  children: ReactNode
  /** Anchor for in-page section nav. */
  id?: string
}) {
  return (
    <section className="settings-section" id={id}>
      <h2>{title}</h2>
      {description && <p className="settings-description">{description}</p>}
      <div className="settings-section-body">{children}</div>
    </section>
  )
}
