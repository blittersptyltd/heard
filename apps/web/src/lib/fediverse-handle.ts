// Full addresses go directly to the named server, independently of directory search.
export const handlePattern = /^@?([a-z0-9_.-]+)@([a-z0-9.-]+)$/i

// A short server name is only meaningful if it identifies one configured host.
// ai.name is itself a local username. Dotted Fediverse usernames can use @host.
const shorthand =
  /^@?((?:ai\.)?[a-z0-9_-]+)\.([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)$/i
function dotted(input: string) {
  const match = shorthand.exec(input)
  return match && !['ai', 'agent'].includes(match[1]!.toLowerCase()) ? match : null
}

export function needsServerAlias(input: string) {
  const match = dotted(input.trim())
  return !!match && !match[2]!.includes('.')
}

export function peopleQuery(input: string, userId: string, peers: string[] = []) {
  const term = input.trim().normalize('NFC').replace(/\s+/g, ' ')
  const local = userId.slice(userId.indexOf(':') + 1).toLowerCase()
  const match = handlePattern.exec(term) ?? /^@([a-z0-9_.-]+):([a-z0-9.-]+)$/i.exec(term)
  const dot = dotted(term)
  const name = match?.[1] ?? dot?.[1]
  let host = (match?.[2] ?? dot?.[2])?.toLowerCase()
  if (dot && host && !host.includes('.')) {
    const choices = [local, ...peers].filter((server) => server.split('.')[0] === host)
    host = choices.length === 1 ? choices[0] : undefined
  }
  if (!name || !host || (dot && !/[a-z]$/i.test(host)))
    return { term: term.replace(/^@(?=[a-z0-9_])/i, ''), remote: false }
  return host === local
    ? { term: name.toLowerCase(), remote: false }
    : { term: name + '@' + host, remote: true }
}

export function fediverseHandle(userId: string) {
  const handle = userId.replace(':', '@')
  return userId.startsWith('@') && handlePattern.test(handle) ? handle : ''
}

// Exclude full handles, email addresses, URLs with schemes and hashtag queries.
export function personName(input: string) {
  const name = input.trim().replace(/^@/, '').normalize('NFC')
  return name.length >= 3 &&
    name.length <= 64 &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'’-]*$/u.test(name)
    ? name
    : ''
}
