import 'server-only'

// Only call after remoteUrl validates the HTTPS destination. The hint
// changes routing alone. A receiving server must treat it as untrusted.
export function configuredPeer(url: URL) {
  return !!process.env.HEARD_DIRECT_PEERS?.split(',').some(
    (peer) => peer.trim().toLowerCase() === url.hostname,
  )
}
export function peerPost(url: URL) {
  return (
    configuredPeer(url) &&
    !url.search &&
    /^\/ap\/[a-z0-9][a-z0-9._-]{0,127}\/posts\/(?:%24|\$)[\w-]{1,255}$/.test(url.pathname)
  )
}
