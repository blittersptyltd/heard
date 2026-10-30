'use client'

import type { HeardClient } from '@heard/core'
import { Avatar } from './person'

export interface GroupAvatarMember {
  userId: string
  name: string
}

/**
 * A group chat's picture. Without one: two members' photos stacked, or the name's initial when
 * fewer than two members are known.
 */
export function GroupAvatar({
  heard,
  mxc,
  name,
  members = [],
  size = 40,
}: {
  heard: HeardClient | null
  mxc: string | null
  name: string
  /** Other members, most relevant first; the first two make the stacked tile. */
  members?: GroupAvatarMember[]
  size?: number
}) {
  if (mxc || members.length < 2) return <Avatar heard={heard} mxc={mxc} name={name} size={size} />
  const small = Math.round(size * 0.68)
  return (
    <span
      data-testid="group-avatar-stack"
      style={{ width: size, height: size }}
      className="relative block shrink-0"
    >
      <span className="absolute top-0 left-0">
        <Avatar
          heard={heard}
          mxc={null}
          userId={members[0]!.userId}
          name={members[0]!.name}
          size={small}
        />
      </span>
      <span className="absolute right-0 bottom-0 rounded-full ring-2 ring-[var(--background)]">
        <Avatar
          heard={heard}
          mxc={null}
          userId={members[1]!.userId}
          name={members[1]!.name}
          size={small}
        />
      </span>
    </span>
  )
}
