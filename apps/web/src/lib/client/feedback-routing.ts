import {
  HEARD_DM_LIKE_EVENT_TYPE,
  HEARD_DM_RECEIVED_EVENT_TYPE,
  isGroupChat,
  roomMessages,
  type HeardClient,
} from '@heard/core'

type Matrix = HeardClient['matrix']
const installed = new WeakSet<Matrix>()

/**
 * Older core sends both encrypted read acknowledgements and likes through
 * sendEvent. Attach only the routing hint before Matrix encrypts the payload.
 * Never include the original message ID in the public relation.
 */
export function installFeedbackRouting(client: Matrix) {
  if (installed.has(client)) return
  const send = client.sendEvent
  client.sendEvent = new Proxy(send, {
    apply(target, receiver, args) {
      const [roomId, type, content] = args
      if (type === HEARD_DM_RECEIVED_EVENT_TYPE || type === HEARD_DM_LIKE_EVENT_TYPE) {
        let notify: string | undefined
        if (type === HEARD_DM_LIKE_EVENT_TYPE && content.liked === true) {
          const room = client.getRoom(roomId)
          if (room)
            notify = isGroupChat(room)
              ? roomMessages(room).find((m) => m.eventId === content.eventId)?.sender
              : 'dm'
        }
        args[2] = {
          ...content,
          'm.relates_to': { rel_type: 'au.heard.feedback', ...(notify ? { notify } : {}) },
        }
      }
      return Reflect.apply(target, receiver, args)
    },
  })
  installed.add(client)
}
