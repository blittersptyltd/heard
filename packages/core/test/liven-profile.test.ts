import { describe, expect, it } from 'vitest'
import {
  livenProfileProjectionSchema,
  planLivenProfileRefresh,
  verifyLivenProfileContent,
  type LivenProfileProjection,
} from '../src/liven-profile.js'

const fixture: LivenProfileProjection = {
  schemaVersion: 'liven.heard-profile/1',
  profileId: 'profile',
  projectionId: 'approval',
  revision: 1,
  contentHash: 'da6a9f643cabab389e609f78052206ca652d5d28b0f017f43af3e462d2e57ab8',
  approvedAt: '2026-11-05T00:00:00Z',
  status: 'approved',
  displayName: 'Alex',
  description: 'Hello.',
  featuredImage: null,
}
const image = {
  assetId: 'asset_fixture',
  assetRevision: 'a'.repeat(64),
  sha256: 'a'.repeat(64),
  byteLength: 240000,
  width: 1080,
  height: 1440,
  mimeType: 'image/jpeg' as const,
  orientation: 1,
}
const applied = (projection: LivenProfileProjection) => ({
  issuer: 'https://livenme.app',
  projection,
})

describe('Liven approved profile boundary (no homeserver required)', () => {
  it('verifies both agreed hash fixtures and rejects tampering', async () => {
    await expect(verifyLivenProfileContent(fixture)).resolves.toEqual(fixture)
    await expect(
      verifyLivenProfileContent({
        ...fixture,
        featuredImage: image,
        contentHash: '5973cff2f9caf3f21519919cb9e8b2f17014bde7daa506ab944fc893a9efae02',
      }),
    ).resolves.toBeDefined()
    await expect(verifyLivenProfileContent({ ...fixture, description: 'Changed' })).rejects.toThrow(
      'could not be verified',
    )
  })
  it('counts UTF-16 descriptions and code-point names without rewriting approval', () => {
    expect(
      livenProfileProjectionSchema.safeParse({
        ...fixture,
        description: '😀'.repeat(250),
        displayName: '😀'.repeat(120),
      }).success,
    ).toBe(true)
    for (const description of ['😀'.repeat(251), 'a'.repeat(501), ' Hello.', '\ud800'])
      expect(livenProfileProjectionSchema.safeParse({ ...fixture, description }).success).toBe(
        false,
      )
    expect(
      livenProfileProjectionSchema.parse({ ...fixture, description: 'e\u0301' }).description,
    ).toBe('e\u0301')
  })
  it('rejects draft leakage, unknown fields and invalid image metadata', () => {
    for (const value of [
      { ...fixture, status: 'draft' },
      { ...fixture, personality: 'private' },
      { ...fixture, featuredImage: { ...image, byteLength: 2097153 } },
      { ...fixture, featuredImage: { ...image, height: 16000000 } },
      { ...fixture, featuredImage: { ...image, assetRevision: 'b'.repeat(64) } },
    ])
      expect(livenProfileProjectionSchema.safeParse(value).success).toBe(false)
  })
  it('preserves a crop on text-only approval and requires review on replacement/removal', () => {
    const old = { ...fixture, featuredImage: image }
    const next = { ...old, revision: 2, projectionId: 'approval-2', description: 'New text' }
    expect(planLivenProfileRefresh(applied(old), applied(next))).toEqual({
      changed: true,
      avatar: 'preserve',
    })
    expect(
      planLivenProfileRefresh(
        applied(old),
        applied({ ...next, featuredImage: { ...image, assetId: 'replacement' } }),
      ).avatar,
    ).toBe('review-crop')
    expect(
      planLivenProfileRefresh(applied(old), applied({ ...next, featuredImage: null })).avatar,
    ).toBe('review-removal')
  })
  it('rejects stale revisions, mutated approvals and source swaps', () => {
    expect(() =>
      planLivenProfileRefresh(applied({ ...fixture, revision: 2 }), applied(fixture)),
    ).toThrow('Stale')
    expect(() =>
      planLivenProfileRefresh(applied(fixture), applied({ ...fixture, description: 'Changed' })),
    ).toThrow('changed after approval')
    expect(() =>
      planLivenProfileRefresh(applied(fixture), {
        ...applied(fixture),
        issuer: 'https://other.test',
      }),
    ).toThrow('new link')
    expect(planLivenProfileRefresh(applied(fixture), applied(fixture))).toEqual({
      changed: false,
      avatar: 'preserve',
    })
  })
})
