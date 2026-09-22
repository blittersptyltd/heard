import { beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetOwnProfile, loadOwnProfile, rememberOwnProfile } from '@/lib/client/profile'
import {
  saveWelcomeProfile,
  welcomeExitTarget,
  WelcomeProfileError,
  type WelcomeProfileWriter,
} from '@/lib/client/welcome-profile'

const USER = '@brad:heard.example'
const EXISTING = 'mxc://heard.example/existing'

function writer(overrides: Partial<WelcomeProfileWriter> = {}): WelcomeProfileWriter {
  return {
    userId: USER,
    ensureProfileRoom: vi.fn(async () => '!room:heard.example'),
    setDisplayName: vi.fn(async () => undefined),
    setAvatar: vi.fn(async () => 'mxc://heard.example/new'),
    ...overrides,
  }
}

beforeEach(() => {
  forgetOwnProfile()
})

describe('saveWelcomeProfile', () => {
  it('keeps the existing avatar when no new photo is chosen', async () => {
    const client = writer()
    const saved = await saveWelcomeProfile(client, {
      displayName: 'Brad Down',
      photo: null,
      existingAvatarUrl: EXISTING,
    })

    expect(saved).toEqual({ userId: USER, displayName: 'Brad Down', avatarUrl: EXISTING })
    expect(client.setAvatar).not.toHaveBeenCalled()
    expect(client.setDisplayName).toHaveBeenCalledWith('Brad Down')
    const cached = await loadOwnProfile({ userId: USER } as never)
    expect(cached.avatarUrl).toBe(EXISTING)
  })

  it('uploads a new photo and remembers the returned url', async () => {
    const client = writer()
    const prepared = new Blob(['jpeg-bytes'], { type: 'image/jpeg' })
    const prepare = vi.fn(async () => ({ blob: prepared, mimetype: 'image/jpeg' }))
    const photo = new Blob(['original'], { type: 'image/jpeg' })

    const saved = await saveWelcomeProfile(
      client,
      { displayName: 'Brad Down', photo, existingAvatarUrl: EXISTING },
      prepare,
    )

    expect(prepare).toHaveBeenCalledWith(photo)
    expect(client.setAvatar).toHaveBeenCalledWith(prepared, 'image/jpeg')
    expect(saved.avatarUrl).toBe('mxc://heard.example/new')
    const cached = await loadOwnProfile({ userId: USER } as never)
    expect(cached.avatarUrl).toBe('mxc://heard.example/new')
  })

  it('does not write the profile when the photo cannot be prepared', async () => {
    rememberOwnProfile({ userId: USER, displayName: 'Brad Down', avatarUrl: EXISTING })
    const client = writer()
    const prepare = vi.fn(async () => {
      throw new Error('not an image')
    })

    await expect(
      saveWelcomeProfile(
        client,
        { displayName: 'Brad Down', photo: new Blob(['x']), existingAvatarUrl: EXISTING },
        prepare,
      ),
    ).rejects.toThrow('Could not read that photo. Try another.')

    expect(client.ensureProfileRoom).not.toHaveBeenCalled()
    expect(client.setDisplayName).not.toHaveBeenCalled()
    expect(client.setAvatar).not.toHaveBeenCalled()
    const cached = await loadOwnProfile({ userId: USER } as never)
    expect(cached.avatarUrl).toBe(EXISTING)
  })

  it('rejects an oversized photo before any profile write', async () => {
    const client = writer()
    const prepare = vi.fn()
    await expect(
      saveWelcomeProfile(
        client,
        {
          displayName: 'Brad Down',
          photo: { size: 8 * 1024 * 1024 + 1 } as Blob,
          existingAvatarUrl: EXISTING,
        },
        prepare,
      ),
    ).rejects.toBeInstanceOf(WelcomeProfileError)
    expect(prepare).not.toHaveBeenCalled()
    expect(client.setAvatar).not.toHaveBeenCalled()
    expect(client.setDisplayName).not.toHaveBeenCalled()
  })

  it('does not replace the avatar when the upload fails', async () => {
    rememberOwnProfile({ userId: USER, displayName: 'Brad Down', avatarUrl: EXISTING })
    const client = writer({
      setAvatar: vi.fn(async () => {
        throw new Error('upload failed')
      }),
    })
    const prepare = vi.fn(async () => ({
      blob: new Blob(['jpeg'], { type: 'image/jpeg' }),
      mimetype: 'image/jpeg',
    }))

    await expect(
      saveWelcomeProfile(
        client,
        { displayName: 'Brad Down', photo: new Blob(['x']), existingAvatarUrl: EXISTING },
        prepare,
      ),
    ).rejects.toThrow('upload failed')

    const cached = await loadOwnProfile({ userId: USER } as never)
    expect(cached.avatarUrl).toBe(EXISTING)
  })

  it('rejects an empty name before any profile write', async () => {
    const client = writer()
    await expect(
      saveWelcomeProfile(client, { displayName: '   ', photo: null, existingAvatarUrl: EXISTING }),
    ).rejects.toThrow('Enter a name between 1 and 64 characters.')
    expect(client.ensureProfileRoom).not.toHaveBeenCalled()
  })
})

describe('welcome exit', () => {
  it('back and cancel do not clear a remembered avatar', async () => {
    rememberOwnProfile({ userId: USER, displayName: 'Brad Down', avatarUrl: EXISTING })
    expect(welcomeExitTarget(2)).toBe('back')
    expect(welcomeExitTarget(1)).toBe('/home')
    expect(welcomeExitTarget(0)).toBe('/home')
    const cached = await loadOwnProfile({ userId: USER } as never)
    expect(cached).toEqual({ userId: USER, displayName: 'Brad Down', avatarUrl: EXISTING })
  })
})
