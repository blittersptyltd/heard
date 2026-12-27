// Account IDs and status IDs can exceed Number.MAX_SAFE_INTEGER.
// A numeric name under /users/ is still a username, even on a new instance.
export function mastodonAccount(url: URL) {
  if (url.search || url.hash) return
  const id = /^\/ap\/users\/(\d{1,32})$/.exec(url.pathname)?.[1]
  if (id) return { id, endpoint: url.origin + '/api/v1/accounts/' + id }
  const username = /^\/users\/([\w.-]+)$/.exec(url.pathname)?.[1]
  if (username)
    return {
      username,
      endpoint: url.origin + '/api/v1/accounts/lookup?acct=' + encodeURIComponent(username),
    }
}

export function mastodonStatusId(url: URL) {
  if (url.search || url.hash) return
  return /^\/(?:users\/[^/]+|ap\/users\/\d{1,32})\/statuses\/(\d{1,32})$/.exec(url.pathname)?.[1]
}
