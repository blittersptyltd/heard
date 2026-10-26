'use client'

import Link from 'next/link'
import type { HeardClient } from '@heard/core'
import { Avatar } from './person'
import { localpart } from '@/lib/client/profile'

export function DmParticipantHeading({
  heard,
  userId,
  name,
  avatarUrl,
}: {
  heard: HeardClient | null
  userId: string
  name: string
  avatarUrl: string | null
}) {
  return (
    <Link
      href={`/u/${encodeURIComponent(localpart(userId))}`}
      className="inline-flex min-h-11 min-w-0 items-center gap-3 rounded-xl pr-3 hover:bg-gray-500/10 focus-visible:outline-2 focus-visible:outline-offset-2"
      aria-label={`View ${name}'s profile`}
    >
      <Avatar heard={heard} mxc={avatarUrl} name={name} size={40} />
      <span className="truncate">{name}</span>
    </Link>
  )
}
