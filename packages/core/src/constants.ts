/** Room kinds that make up every heard surface. */
export const HEARD_GROUP_KINDS = ['profile', 'shared', 'dm'] as const
export type HeardGroupKind = (typeof HEARD_GROUP_KINDS)[number]

/** State event type carrying the heard room kind. */
export const HEARD_GROUP_EVENT_TYPE = 'au.heard.group'
/** Timeline event type for a profile post. */
export const HEARD_POST_EVENT_TYPE = 'au.heard.post'

/** The only encryption algorithm heard rooms use. */
export const MEGOLM_ALGORITHM = 'm.megolm.v1.aes-sha2'

/**
 * Preview (demo) units for an AI reply that carries an image. Mirrors `DM_IMAGE_UNITS` in
 * @heard/agent-sdk without importing the Node SDK; a test there keeps the two aligned.
 * Nothing is charged while billing is in preview.
 */
export const AI_IMAGE_REPLY_UNITS = 5
