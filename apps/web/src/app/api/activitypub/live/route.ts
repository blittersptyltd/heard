import postgres from 'postgres'

export const dynamic = 'force-dynamic'

// One LISTEN socket per standalone web process. The login has no application
// table grants. Only opaque invalidations may leave the server, never row data.
const clients = new Set<(frame: string) => void>()
let listener: Promise<unknown> | undefined
function send(frame: string) {
  for (const client of clients) client(frame)
}
function listen(password: string) {
  if (!listener) {
    const sql = postgres({
      host: 'db',
      port: 5432,
      database: 'postgres',
      username: 'heard_live',
      password,
      max: 1,
      connect_timeout: 5,
      fetch_types: false,
    })
    let joined = false
    listener = sql
      .listen(
        'heard_discussion_v1',
        (key) => {
          if (/^[0-9a-f]{64}$/.test(key)) send('data: ' + key + '\n\n')
        },
        () => {
          // postgres.js re-LISTENs after a disconnect. Re-read any changes
          // that may have been missed while the database was unavailable.
          if (joined) send('event: recover\ndata: 1\n\n')
          joined = true
        },
      )
      .catch(async () => {
        listener = undefined
        await sql.end({ timeout: 1 })
        throw Error('Live updates unavailable')
      })
  }
  return listener
}

export async function GET(request: Request) {
  const password = process.env.HEARD_LIVE_PASSWORD
  if (!password || process.env.VERCEL_ENV) return new Response(null, { status: 404 })
  if (request.headers.get('sec-fetch-site') === 'cross-site')
    return new Response(null, { status: 403 })
  try {
    await listen(password)
  } catch {
    return new Response(null, { status: 503 })
  }
  const encoder = new TextEncoder()
  let stop: (reason?: Event | false) => void
  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const write = (frame: string) => {
          if (!controller.desiredSize) return stop()
          controller.enqueue(encoder.encode(frame))
        }
        const pulse = setInterval(() => write(': keep-alive\n\n'), 20000)
        stop = (reason) => {
          if (!clients.delete(write)) return
          clearInterval(pulse)
          request.signal.removeEventListener('abort', stop)
          if (reason !== false && controller.desiredSize !== null) controller.close()
        }
        clients.add(write)
        request.signal.addEventListener('abort', stop, { once: true })
        if (request.signal.aborted) return stop()
        write('retry: 2500\n\n')
      },
      cancel() {
        stop(false)
      },
    },
    { highWaterMark: 128 },
  )
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'private, no-store, no-transform',
      'X-Accel-Buffering': 'no',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  })
}
