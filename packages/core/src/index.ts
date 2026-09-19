/** Room kinds that make up every heard surface. */
export const HEARD_GROUP_KINDS = ['profile', 'shared', 'dm'] as const
export type HeardGroupKind = (typeof HEARD_GROUP_KINDS)[number]

/** State event type carrying the heard room kind. */
export const HEARD_GROUP_EVENT_TYPE = 'au.heard.group'
/** Timeline event type for a profile post. */
export const HEARD_POST_EVENT_TYPE = 'au.heard.post'
