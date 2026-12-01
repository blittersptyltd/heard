import {
  changePostAudience,
  type HeardClient,
  type HeardPost,
  type PostAudience,
} from '@heard/core'

export async function updatePostAudience(
  heard: HeardClient,
  post: HeardPost,
  target: PostAudience,
  allowQuotes?: boolean,
) {
  const id = post.originalId ?? post.eventId
  const key = 'heard:post-audience:' + heard.userId + ':' + heard.matrix.getDeviceId() + ':' + id
  async function request(data: Record<string, string>) {
    const response = await fetch('/api/post-audience', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + heard.matrix.getAccessToken(),
      },
      body: JSON.stringify({ ...data, id }),
    })
    if (response.status === 409)
      throw Error(
        'Another device changed this post or is still updating it. Finish the change there and refresh.',
      )
    if (!response.ok) throw Error('Could not confirm the audience change. Retry on this device.')
    return response
  }
  async function run() {
    type Source = Pick<HeardPost, 'roomId' | 'eventId' | 'originalId' | 'author' | 'ts'>
    type Operation = {
      operation: string
      target: PostAudience
      source: Source
      allowQuotes?: boolean
      destination?: string
    }
    async function perform(
      source: Source,
      audience: PostAudience,
      quoting?: boolean,
      saved?: Operation,
    ) {
      let op = saved
      const destination =
        saved?.destination ??
        (await changePostAudience(
          heard.matrix,
          source,
          audience,
          async () => {
            if (op) return
            const result = await request({
              action: 'claim',
              source: source.eventId,
              target: audience,
            })
            op = {
              operation: (await result.json()).operation,
              source,
              target: audience,
              allowQuotes: quoting,
            }
            localStorage.setItem(key, JSON.stringify(op))
          },
          quoting,
        ))
      if (!op) return
      localStorage.setItem(key, JSON.stringify({ ...op, destination }))
      await request({ action: 'finish', operation: op.operation, destination })
      localStorage.removeItem(key)
    }
    const previous = localStorage.getItem(key)
    if (previous) {
      const saved = JSON.parse(previous) as Operation
      await perform(saved.source, saved.target, saved.allowQuotes, saved)
      if (saved.target === target) {
        if (allowQuotes !== undefined && saved.allowQuotes !== allowQuotes)
          throw Error(
            'The previous audience change is complete. Reopen the post to update quoting.',
          )
        return
      }
    }
    const { roomId, eventId, originalId, author, ts } = post
    await perform({ roomId, eventId, originalId, author, ts }, target, allowQuotes)
  }
  if (navigator.locks) await navigator.locks.request(key, run)
  else await run()
}
