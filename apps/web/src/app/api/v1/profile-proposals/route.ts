import type { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { z } from 'zod'
import { PROFILE_ISSUER, PROFILE_SCOPE } from '@/lib/profile-oauth'
import { boundedText, digest, issuerEnabled, oauthResponse } from '@/lib/server/profile-oauth'
import { createAdminClient } from '@/lib/server/supabase-admin'
const proposal = z
  .object({
    displayName: z.string().trim().min(1).max(120),
    bio: z.string().max(500).optional(),
    image: z
      .string()
      .max(750000)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/)
      .optional(),
  })
  .strict()
export async function POST(req: NextRequest) {
  try {
    const bearer = req.headers.get('authorization')?.match(/^Bearer (hpa_[a-zA-Z0-9_-]{43})$/)
    if (!issuerEnabled(req) || !bearer) return oauthResponse({ error: 'invalid_token' }, 401)
    const db = createAdminClient()
    const grant = {
      issuer: PROFILE_ISSUER,
      client_id: 'liven',
      scope: PROFILE_SCOPE,
      token_hash: digest(bearer[1]!),
    }
    const valid = () =>
      db
        .from('profile_oauth_grants')
        .select('owner_id')
        .match(grant)
        .gt('token_expires_at', new Date().toISOString())
        .maybeSingle()
        .throwOnError()
    if (!(await valid()).data) return oauthResponse({ error: 'invalid_token' }, 401)
    if (!req.headers.get('content-type')?.startsWith('application/json'))
      return oauthResponse({ error: 'invalid_request' }, 415)
    const raw = await boundedText(req, 760000)
    if (!raw) return oauthResponse({ error: 'invalid_request' }, 400)
    let draft
    try {
      draft = proposal.parse(JSON.parse(raw))
      if (draft.image) {
        const input = Buffer.from(draft.image, 'base64')
        if (!input.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw Error()
        const image = sharp(input, { limitInputPixels: 1024 * 1024 })
        draft.image = (
          await image.resize(384, 384, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()
        ).toString('base64')
      }
    } catch {
      return oauthResponse({ error: 'invalid_proposal' }, 400)
    }
    // Consuming the token and storing the draft are one conditional write.
    const { data } = await db
      .from('profile_oauth_grants')
      .update({ token_hash: null, proposal_id: randomUUID(), proposal: draft })
      .match(grant)
      .gt('token_expires_at', new Date().toISOString())
      .select('proposal_id')
      .maybeSingle()
      .throwOnError()
    return data
      ? oauthResponse({ status: 'pending_review' }, 201)
      : oauthResponse({ error: 'invalid_token' }, 401)
  } catch {
    return oauthResponse({ error: 'temporarily_unavailable' }, 503)
  }
}
