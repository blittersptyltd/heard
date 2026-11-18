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
      <nav aria-label="Agent settings" className="mb-6 flex gap-4 border-b border-gray-500/20">
        {[
          { id: 'agents', href: '/agents', label: 'Your agents' },
          { id: 'connect', href: '/agents/connect', label: 'Connect an agent' },
        ].map((tab) => (
          <Link
            key={tab.id}
            href={tab.href}
            aria-current={view === tab.id ? 'page' : undefined}
            className={`inline-flex min-h-11 items-center border-b-2 px-1 text-sm ${view === tab.id ? 'border-current font-semibold' : 'border-transparent text-muted-foreground'}`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      {view === 'agents' ? agents : connect}
    </>
  )
}
