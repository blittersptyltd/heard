/**
 * Matrix delegation. The server name (the part after the colon in user ids) is the
 * web app's domain; the homeserver itself runs on another host. These two documents,
 * served from the web domain, tell clients and other servers where it is.
 */

export interface WellKnownClient {
  'm.homeserver': { base_url: string }
}

export interface WellKnownServer {
  'm.server': string
}

/** `/.well-known/matrix/client`: where clients find the homeserver. */
export function wellKnownClient(homeserverUrl: string): WellKnownClient {
  return { 'm.homeserver': { base_url: normaliseBase(homeserverUrl) } }
}

/** `/.well-known/matrix/server`: where other homeservers federate to (host:port). */
export function wellKnownServer(homeserverUrl: string): WellKnownServer {
  const url = new URL(homeserverUrl)
  const port = url.port || (url.protocol === 'https:' ? '443' : '80')
  return { 'm.server': `${url.hostname}:${port}` }
}

function normaliseBase(raw: string): string {
  const url = new URL(raw)
  url.pathname = url.pathname.replace(/\/+$/, '')
  return url.toString().replace(/\/+$/, '')
}
