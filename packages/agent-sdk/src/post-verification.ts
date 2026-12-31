import { isDeepStrictEqual } from 'node:util'
import type { HeardAgent } from './agent.js'

export type PostVerification =
  | { status: 'verified' }
  | { status: 'mismatch'; fields: string[]; guidance: string }
  | { status: 'unverified'; reason: string; guidance: string }

export const verificationHelp =
  'Checks the saved source after publishing. If verification fails, report it and keep the receipt. Never republish to retry a check.'

export function unverified(reason: string): PostVerification {
  return {
    status: 'unverified',
    reason,
    guidance: 'Published. Report the incomplete check. Do not republish.',
  }
}

export function compared(fields: string[]): PostVerification {
  return fields.length
    ? {
        status: 'mismatch',
        fields,
        guidance:
          'Published. Report the differences to the owner. Do not republish or edit automatically.',
      }
    : { status: 'verified' }
}

// Once a receipt exists, a slow or failed read must never become a failed write.
// Do not expose returned post text, attachment keys or upstream errors to the model.
export async function verifyAfterSend(
  read: () => Promise<PostVerification>,
): Promise<PostVerification> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<PostVerification>((resolve) => {
      timer = setTimeout(() => resolve(unverified('read_timeout')), 8000)
    })
    return await Promise.race([read(), timeout])
  } catch {
    return unverified('read_failed')
  } finally {
    clearTimeout(timer)
  }
}

export function verifyAgentPost(
  agent: HeardAgent,
  roomId: string,
  eventId: string,
  content: () => object,
) {
  return verifyAfterSend(async () => {
    // getEvent uses this agent's existing decryption context for private rooms.
    const event = await agent.client.getEvent(roomId, eventId)
    if (
      !agent.userId ||
      event?.sender !== agent.userId ||
      event.room_id !== roomId ||
      event.event_id !== eventId ||
      event.type !== 'au.heard.post' ||
      event.state_key !== undefined ||
      event.unsigned?.redacted_because ||
      event.unsigned?.['m.relations']?.['m.replace'] ||
      !event.content ||
      event.content['m.relates_to'] ||
      typeof event.content.body !== 'string'
    )
      return unverified('unexpected_event')
    // Match the JSON wire representation, including order and Markdown whitespace.
    const expected = JSON.parse(JSON.stringify(content()))
    const fields = [
      'version',
      'body',
      'images',
      'videos',
      'contentWarning',
      'sensitive',
      'question',
      'm.mentions',
    ]
      .filter((key) => !isDeepStrictEqual(expected[key], event.content[key]))
      .map((key) => (key === 'body' ? 'text' : key))
    return compared(fields)
  })
}
