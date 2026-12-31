import { herdRoomIdSchema } from '@heard/core/herd-content'
import { NextResponse, type NextRequest } from 'next/server'
import { warningFields } from '@heard/core/post-identity'
import { z } from 'zod'
import { ownerAccessDeps } from '@/lib/server/owner-access-deps'
import { publishAsOwner } from '@/lib/server/post-as-owner'

const IMAGE = z.object({
  base64: z.string().min(1).max(34_000_000).optional(),
  mxc: z.string().min(1).max(512).optional(),
  url: z.string().min(1).max(512).optional(),
  mimetype: z.string().min(1).max(100).optional(),
  width: z.number().int().positive().max(20_000).optional(),
  height: z.number().int().positive().max(20_000).optional(),
  size: z
    .number()
    .int()
    .nonnegative()
    .max(24 * 1024 * 1024)
    .optional(),
})

const BODY = z.object({
  ...warningFields,
  herdId: herdRoomIdSchema.optional(),
  text: z.string().trim().max(25_000).default(''),
  images: z.array(IMAGE).max(6).default([]),
  audience: z.enum(['connections', 'everyone']).default('connections'),
  viaAgent: z.boolean().default(true),
})

function bearer(req: NextRequest): string {
  const auth = req.headers.get('authorization') ?? ''
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
}

/**
 * Agent publishes to the owner's profile as the owner.
 * Authenticated with the agent access token, not the owner's day-to-day session.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const token = bearer(req)
  if (!token) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const parsed = BODY.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const out = await publishAsOwner(ownerAccessDeps(), {
      agentToken: token,
      ...parsed.data,
      verify: req.headers.get('x-heard-verify-post') === '1',
    })
    if (out.status === 200) return NextResponse.json(out.result)
    return NextResponse.json({ error: out.error }, { status: out.status })
  } catch (error) {
    console.error('post as owner failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}
