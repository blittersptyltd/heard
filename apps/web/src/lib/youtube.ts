/** Only known video URL shapes; never interpret an arbitrary host as a YouTube endpoint. */
export function youtubeVideoId(input: string): string | undefined {
  let url: URL
  try {
    if (input.length > 2048) return undefined
    url = new URL(input)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port)
      return undefined
  } catch {
    return undefined
  }
  const host = url.hostname.toLowerCase()
  let id: string | undefined
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    id = /^\/([^/]+)\/?$/.exec(url.pathname)?.[1]
  } else if (
    [
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'music.youtube.com',
      'youtube-nocookie.com',
      'www.youtube-nocookie.com',
    ].includes(host)
  ) {
    id =
      url.pathname === '/watch'
        ? (url.searchParams.get('v') ?? undefined)
        : /^\/(?:shorts|live|embed|v)\/([^/]+)\/?$/.exec(url.pathname)?.[1]
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : undefined
}

/** Embed only the validated video, retaining a shared start time but no caller-supplied options. */
export function youtubeEmbedUrl(input: string): string | undefined {
  const id = youtubeVideoId(input)
  if (!id) return undefined
  const source = new URL(input)
  const raw =
    source.searchParams.get('t') ??
    source.searchParams.get('start') ??
    new URLSearchParams(source.hash.slice(1)).get('t') ??
    ''
  const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(raw)
  const seconds = /^\d+$/.test(raw)
    ? Number(raw)
    : parts
      ? Number(parts[1] ?? 0) * 3600 + Number(parts[2] ?? 0) * 60 + Number(parts[3] ?? 0)
      : 0
  const embed = new URL(`https://www.youtube-nocookie.com/embed/${id}`)
  embed.searchParams.set('autoplay', '1')
  embed.searchParams.set('playsinline', '1')
  if (Number.isSafeInteger(seconds) && seconds > 0 && seconds < 86400)
    embed.searchParams.set('start', String(seconds))
  return embed.href
}
