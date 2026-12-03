import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/v1/profile-proposals/route'
import { PROFILE_RESOURCE } from '../profile-oauth'
import { digest } from './profile-oauth'
const db = vi.hoisted(() => ({ from: vi.fn() }))
vi.mock('./env', () => ({ serverEnv: () => ({ AUTH_SECURITY_ENABLED: 'true' }) }))
vi.mock('./supabase-admin', () => ({ createAdminClient: () => db }))
const token = 'hpa_' + 's'.repeat(43)
const request = (value: unknown) =>
  new NextRequest(PROFILE_RESOURCE, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  })
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SERVER_NAME', 'heardme.app')
  db.from.mockReset()
})
it('consumes a token only while it is current and queues exactly the accepted fields', async () => {
  let valid = true
  let draft: unknown
  db.from.mockImplementation((table: string) => {
    expect(table).toBe('profile_oauth_grants')
    let update: Record<string, unknown> | undefined
    const query = {
      select: () => query,
      match: (grant: Record<string, unknown>) => {
        expect(grant).toEqual({
          issuer: 'https://heardme.app',
          client_id: 'liven',
          scope: 'profile:propose',
          token_hash: digest(token),
        })
        return query
      },
      gt: (field: string) => {
        expect(field).toBe('token_expires_at')
        return query
      },
      update: (value: Record<string, unknown>) => {
        update = value
        return query
      },
      maybeSingle: () => query,
      throwOnError: async () => {
        if (!valid) return { data: null }
        if (update) {
          expect(update.token_hash).toBe(null)
          valid = false
          draft = update.proposal
          return { data: { proposal_id: update.proposal_id } }
        }
        return { data: { owner_id: '@fixture:heardme.app' } }
      },
    }
    return query
  })
  expect((await POST(request({ displayName: 'Member', owner_id: 'other' }))).status).toBe(400)
  expect((await POST(request({ displayName: 'Member', bio: 'New bio' }))).status).toBe(201)
  expect(draft).toEqual({ displayName: 'Member', bio: 'New bio' })
  expect((await POST(request({ displayName: 'Again' }))).status).toBe(401)
})
