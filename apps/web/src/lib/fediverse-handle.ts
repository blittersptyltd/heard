// Full addresses go directly to the named server, independently of directory search.
export const handlePattern = /^@?([a-z0-9_.-]+)@([a-z0-9.-]+)$/i

export function peopleQuery(input: string, userId: string) {
  const term = input.trim()
  const match = handlePattern.exec(term)
  if (!match) return { term, remote: false }
  const host = match[2]!.toLowerCase()
  const name = match[1]!
  return host === userId.slice(userId.indexOf(':') + 1).toLowerCase()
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
