'use client'

import Link from 'next/link'
import { useId, type ReactNode } from 'react'
import { HerdTags } from './herd-tags'

/**
 * The card at the top of a community (a shared group in the API). It is also the community's card: feature
 * picture, name, topic, description, members and access, Follow and the main action stay visible;
 * the community profile, rules and other details sit in one "About this community" disclosure, collapsed by default. The details stay mounted while hidden so the rules panel
 * keeps loading and reporting whether the viewer may post.
 */
export function GroupHeader({
  name,
  topic,
  description,
  tags,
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
  tags?: string[]
  /** e.g. "Public · Open to join". */
  access?: string
  cover?: ReactNode
  follow?: ReactNode
  memberCount: number | null
  membersHref: string | null
  /** Community settings, for whoever can open them (members); visible above About this community. */
  settingsHref?: string | null
  action?: ReactNode
  about: ReactNode
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const aboutId = useId()
  return (
    <section className="home-controls group-header" aria-label="Community information">
      <div className="flex items-center gap-4">
        {cover ? <div className="group-header-cover">{cover}</div> : null}
        <div className="min-w-0">
          <h1 data-testid="group-title" className="break-words text-2xl font-semibold">
            {name}
          </h1>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">Community</p>
        </div>
      </div>
      {topic ? (
        <p data-testid="herd-topic" className="mt-4 break-words text-sm">
          {topic}
        </p>
      ) : null}
      {description ? (
        <p
          data-testid="herd-description"
          className="mt-2 whitespace-pre-wrap text-sm text-gray-600 [overflow-wrap:anywhere] dark:text-gray-300"
        >
          {description}
        </p>
      ) : null}
      {tags?.length ? (
        <div className="mt-3">
          <HerdTags tags={tags} />
        </div>
      ) : null}
      <p className="mt-3 flex flex-wrap items-center gap-x-2 text-sm text-gray-600 dark:text-gray-400">
        {membersHref && memberCount !== null ? (
          <Link
            href={membersHref}
            data-testid="members-link"
            className="inline-flex min-h-11 items-center text-gray-900 underline dark:text-gray-100"
          >
            {memberCount} {memberCount === 1 ? 'member' : 'members'}
          </Link>
        ) : null}
        {membersHref && memberCount !== null && access ? <span aria-hidden="true">·</span> : null}
        {access ? <span data-testid="herd-access">{access}</span> : null}
      </p>
      <div className="group-header-action">
        {follow}
        {settingsHref ? (
          <Link
            href={settingsHref}
            data-testid="herd-settings-link"
            className="inline-flex min-h-11 items-center text-sm underline"
          >
            Community settings
          </Link>
        ) : null}
        {action}
      </div>
      <button
        type="button"
        data-testid="group-about-toggle"
        aria-expanded={open}
        aria-controls={aboutId}
        onClick={() => onOpenChange(!open)}
        className="group-header-toggle"
      >
        <span>About this community</span>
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
        aria-label="About this community"
        data-testid="group-about"
        hidden={!open}
      >
        {about}
      </div>
    </section>
  )
}
