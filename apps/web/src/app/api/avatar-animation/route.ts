import { NextResponse, type NextRequest } from 'next/server'
import sharp from 'sharp'
import { whoIs } from '@/lib/server/matrix-auth'
import { animationDeps } from '@/lib/server/avatar-animation-deps'
import {
  animationInputSchema,
  startAnimation,
  animationResult,
  downloadAnimation,
  AnimationError,
} from '@/lib/server/avatar-animation'
export const maxDuration = 60
const HEADERS = { 'Cache-Control': 'no-store' }
function fail(error: unknown) {
  if (error instanceof SyntaxError)
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400, headers: HEADERS })
  if (!(error instanceof AnimationError))
    console.error('avatar animation request failed', { kind: 'service_error' })
  return NextResponse.json(
    {
      error:
        error instanceof AnimationError
          ? error.message
          : 'Animation is unavailable. Try again shortly.',
    },
    { status: error instanceof AnimationError ? error.status : 503, headers: HEADERS },
  )
}
export async function GET(req: NextRequest): Promise<Response> {
  try {
    const user = await whoIs(req)
    if (!user) throw new AnimationError(401, 'Please sign in.')
    const deps = animationDeps()
    const id = req.nextUrl.searchParams.get('id')
    if (!id) {
      const config = await deps.config()
      return NextResponse.json(
        { enabled: !!config?.enabled, provider: config?.provider ?? 'fal' },
        { headers: HEADERS },
      )
    }
    const result = await animationResult(deps, user, id)
    if (req.nextUrl.searchParams.get('download') === '1' && result.video) {
      const video = result.video
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(video)
            controller.close()
          },
        }),
        { headers: { ...HEADERS, 'Content-Type': 'video/mp4' } },
      )
    }
    if (req.nextUrl.searchParams.get('download') === '1' && result.url)
      return new Response(await downloadAnimation(deps, result.url), {
        headers: { ...HEADERS, 'Content-Type': 'video/mp4' },
      })
    return NextResponse.json({ status: result.status }, { headers: HEADERS })
  } catch (error) {
    return fail(error)
  }
}
export async function POST(req: NextRequest): Promise<Response> {
  try {
    const user = await whoIs(req)
    if (!user) throw new AnimationError(401, 'Please sign in.')
    if (!req.headers.get('content-type')?.includes('application/json'))
      throw new AnimationError(415, 'JSON is required.')
    const raw = await req.text()
    if (raw.length > 2_800_100) throw new AnimationError(413, 'Choose a smaller photo.')
    const parsed = animationInputSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) throw new AnimationError(400, 'Choose a photo and confirm sharing it.')
    // Re-encode on the server too: remove metadata, bound pixels and reject disguised files.
    let photo: Buffer
    try {
      photo = await sharp(Buffer.from(parsed.data.image.split(',')[1]!, 'base64'), {
        limitInputPixels: 16_000_000,
      })
        .rotate()
        .resize(512, 512, { fit: 'cover' })
        .jpeg({ quality: 85 })
        .toBuffer()
    } catch {
      throw new AnimationError(400, 'Could not read that photo.')
    }
    const id = await startAnimation(animationDeps(), user, {
      consent: true,
      provider: parsed.data.provider,
      image: `data:image/jpeg;base64,${photo.toString('base64')}`,
    })
    return NextResponse.json({ id }, { status: 202, headers: HEADERS })
  } catch (error) {
    return fail(error)
  }
}
