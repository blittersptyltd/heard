import type { HeardPost } from '@heard/core'

// Only verified outside replies exclude Heard echoes. Raw origin totals can
// already include our replies, so never add the two unverified counts.
export function remoteComments(
  remote: NonNullable<HeardPost['remote']>,
  local = remote.engagement?.comments ?? 0,
  outside = remote.totals?.visible,
) {
  return outside === undefined ? Math.max(remote.replyCount ?? 0, local) : outside + local
}
