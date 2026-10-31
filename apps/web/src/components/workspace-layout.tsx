import Link from 'next/link'
import type { ReactNode } from 'react'

export interface WorkspaceSection {
  href: string
  label: string
}

export const SETTINGS_SECTIONS: WorkspaceSection[] = [
  { href: '/settings', label: 'Overview' },
  { href: '/settings/profile', label: 'Profile' },
  { href: '/settings/devices', label: 'Devices' },
  { href: '/agents', label: 'Connect an agent' },
  { href: '/settings/agents', label: 'Your assistants' },
  { href: '/security', label: 'Security' },
  { href: '/settings/data', label: 'Your data' },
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
  /** Section nav; defaults to the account settings pages. `#id` links jump within the page. */
  sections?: WorkspaceSection[]
  navLabel?: string
}) {
  return (
    <div className="workspace-shell">
      <a href="#workspace-content" className="workspace-skip">
        Skip to content
      </a>
      {header}
      <div className={`workspace-grid ${active ? '' : 'workspace-grid-single'}`}>
        {active && (
          <nav aria-label={`${navLabel} sections`} className="workspace-sections">
            <p className="workspace-nav-label">{navLabel}</p>
            <div>
              {sections.map((section) =>
                section.href.startsWith('#') ? (
                  <a
                    key={section.href}
                    href={section.href}
                    aria-current={active === section.href ? 'page' : undefined}
                  >
                    {section.label}
                  </a>
                ) : (
                  <Link
                    key={section.href}
                    href={section.href}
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
