'use client'

import Link from 'next/link'
import { useId, type ReactNode } from 'react'

/**
 * The compact card at the top of a herd (a shared group in the API): label, name, topic, member
 * count and the main action stay visible; description, rules and other details sit in one
 * "About this herd" disclosure, collapsed by default. The details stay mounted while hidden so the rules panel
 * keeps loading and reporting whether the viewer may post.
 */
export function GroupHeader({
  name,
  topic,
  memberCount,
  membersHref,
  action,
  about,
  open,
  onOpenChange,
}: {
  name: string
  topic?: string
  memberCount: number | null
  membersHref: string | null
  action?: ReactNode
  about: ReactNode
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const aboutId = useId()
  return (
    <section className="home-controls group-header" aria-label="Herd information">
      <div className="group-header-row">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-widest text-gray-500">Herd</p>
          <h1 data-testid="group-title" className="mt-1 break-words text-2xl font-semibold">
            {name}
          </h1>
          {topic ? (
            <p data-testid="herd-topic" className="mt-1 text-sm break-words">
              {topic}
            </p>
          ) : null}
          {membersHref && memberCount !== null ? (
            <Link
              href={membersHref}
              data-testid="members-link"
              className="mt-1 inline-flex min-h-8 items-center text-sm underline"
            >
              {memberCount} {memberCount === 1 ? 'member' : 'members'}
            </Link>
          ) : null}
        </div>
        {action ? <div className="group-header-action">{action}</div> : null}
      </div>
      <button
        type="button"
        data-testid="group-about-toggle"
        aria-expanded={open}
        aria-controls={aboutId}
        onClick={() => onOpenChange(!open)}
        className="group-header-toggle"
      >
        <span>About this herd</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={open ? 'rotate-180 transition-transform' : 'transition-transform'}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <div
        id={aboutId}
        role="region"
        aria-label="About this herd"
        data-testid="group-about"
        hidden={!open}
      >
        {about}
      </div>
    </section>
  )
}
