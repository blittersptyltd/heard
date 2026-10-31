'use client'

import Link from 'next/link'
import { useId, type ReactNode } from 'react'

/**
 * The card at the top of a herd (a shared group in the API). It is also the herd's card: feature
 * picture, name, topic, description, members and access, Follow and the main action stay visible;
 * the herd profile, rules and other details sit in one "About this herd" disclosure, collapsed by default. The details stay mounted while hidden so the rules panel
 * keeps loading and reporting whether the viewer may post.
 */
export function GroupHeader({
  name,
  topic,
  description,
  access,
  cover,
  follow,
  memberCount,
  membersHref,
  settingsHref = null,
  action,
  about,
  open,
  onOpenChange,
}: {
  name: string
  topic?: string
  description?: string
  /** e.g. "Public · Open to join". */
  access?: string
  cover?: ReactNode
  follow?: ReactNode
  memberCount: number | null
  membersHref: string | null
  /** Herd settings, for whoever can open them (members); shown first under About this herd. */
  settingsHref?: string | null
  action?: ReactNode
  about: ReactNode
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const aboutId = useId()
  return (
    <section className="home-controls group-header" aria-label="Herd information">
      {cover ? <div className="group-header-cover">{cover}</div> : null}
      <div className="group-header-row">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-widest text-gray-600 dark:text-gray-400">Herd</p>
          <h1 data-testid="group-title" className="mt-1 break-words text-2xl font-semibold">
            {name}
          </h1>
          {topic ? (
            <p data-testid="herd-topic" className="mt-1 text-sm break-words">
              {topic}
            </p>
          ) : null}
          {description ? (
            <p
              data-testid="herd-description"
              className="mt-2 text-sm whitespace-pre-wrap text-gray-600 [overflow-wrap:anywhere] dark:text-gray-300"
            >
              {description}
            </p>
          ) : null}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-gray-600 dark:text-gray-400">
            {membersHref && memberCount !== null ? (
              <Link
                href={membersHref}
                data-testid="members-link"
                className="inline-flex min-h-8 items-center text-gray-900 underline dark:text-gray-100"
              >
                {memberCount} {memberCount === 1 ? 'member' : 'members'}
              </Link>
            ) : null}
            {membersHref && memberCount !== null && access ? (
              <span aria-hidden="true">·</span>
            ) : null}
            {access ? <span data-testid="herd-access">{access}</span> : null}
          </p>
        </div>
        {action || follow ? (
          <div className="group-header-action">
            {follow}
            {action}
          </div>
        ) : null}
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
        {settingsHref ? (
          <Link
            href={settingsHref}
            data-testid="herd-settings-link"
            className="mt-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium underline"
          >
            Herd settings
            <span aria-hidden="true">→</span>
          </Link>
        ) : null}
        {about}
      </div>
    </section>
  )
}
