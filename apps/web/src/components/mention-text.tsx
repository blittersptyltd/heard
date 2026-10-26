'use client'

import { useMemo } from 'react'
import { localpart, type HeardClient } from '@heard/core'
import { ProfileHoverLink } from '@/components/profile-hover-link'

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function MentionText({
  heard,
  body,
  mentions,
}: {
  heard: HeardClient
  body: string
  mentions: string[]
}) {
  const handles = useMemo(
    () => new Map(mentions.map((userId) => [`@${localpart(userId)}`.toLowerCase(), userId])),
    [mentions],
  )
  if (!handles.size) return body
  const pattern = new RegExp(
    `(${[...handles.keys()].map(escapeRegExp).join('|')})(?![a-z0-9._-])`,
    'gi',
  )
  return body.split(pattern).map((part, index) => {
    const userId = handles.get(part.toLowerCase())
    if (!userId) return part
    return (
      <ProfileHoverLink
        key={`${userId}:${index}`}
        heard={heard}
        userId={userId}
        className="font-medium underline decoration-current/40 underline-offset-2 hover:decoration-current focus:decoration-current"
      />
    )
  })
}
