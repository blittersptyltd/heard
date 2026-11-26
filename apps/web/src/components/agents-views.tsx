import Link from 'next/link'
import type { ReactNode } from 'react'

export type AgentsView = 'agents' | 'connect'

/** Separate routes keep refresh, back and bookmarks on the selected settings view. */
export function AgentsViews({
  view,
  agents,
  connect,
}: {
  view: AgentsView
  agents: ReactNode
  connect: ReactNode
}) {
  return (
    <>
      <nav aria-label="Agent settings" className="settings-tabs">
        {[
          { id: 'agents', href: '/agents', label: 'Your agents' },
          { id: 'connect', href: '/agents/connect', label: 'Connect an agent' },
        ].map((tab) => (
          <Link
            key={tab.id}
            href={tab.href}
            aria-current={view === tab.id ? 'page' : undefined}
            className="text-sm"
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      {view === 'agents' ? agents : connect}
    </>
  )
}
