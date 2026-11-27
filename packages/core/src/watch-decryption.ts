import { MatrixEventEvent, type MatrixEvent } from 'matrix-js-sdk'

type Subscription = { notify: () => void }
const subscriptions = new WeakMap<MatrixEvent, Set<Subscription>>()

/** Share one SDK listener between chat, room-list and feed observers. */
export function watchDecryption(event: MatrixEvent, notify: () => void): () => void {
  let listeners = subscriptions.get(event)
  if (!listeners) {
    listeners = new Set()
    subscriptions.set(event, listeners)
  }
  const current = listeners
  const subscription = { notify }
  current.add(subscription)
  // Keep the dispatcher on the collection so the last unsubscribe can remove it.
  let dispatch = dispatchers.get(current)
  if (!dispatch) {
    dispatch = () => {
      for (const listener of [...current]) {
        if (current.has(listener)) listener.notify()
      }
    }
    dispatchers.set(current, dispatch)
    event.on(MatrixEventEvent.Decrypted, dispatch)
  }
  return () => {
    current.delete(subscription)
    if (current.size === 0 && subscriptions.get(event) === current) {
      event.off(MatrixEventEvent.Decrypted, dispatch!)
      subscriptions.delete(event)
      dispatchers.delete(current)
    }
  }
}
const dispatchers = new WeakMap<Set<Subscription>, () => void>()
