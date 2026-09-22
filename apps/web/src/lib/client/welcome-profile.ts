import { prepareAvatar } from '@/lib/client/images'
import { rememberOwnProfile, type OwnProfile } from '@/lib/client/profile'

const MAX_PHOTO_BYTES = 8 * 1024 * 1024

export class WelcomeProfileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WelcomeProfileError'
  }
}

/** The slice of the client the welcome screen writes through. */
export interface WelcomeProfileWriter {
  userId: string
  ensureProfileRoom(displayName?: string): Promise<string>
  setDisplayName(displayName: string): Promise<void>
  setAvatar(file: Blob, contentType: string): Promise<string>
}

/**
 * Where Back and Cancel go. This is navigation only: it must not upload a photo
 * or rewrite the remembered profile.
 */
export function welcomeExitTarget(historyLength: number): 'back' | '/home' {
  return historyLength > 1 ? 'back' : '/home'
}

/**
 * Saves the name and, only when a new photo was picked, the avatar.
 * An unchanged photo keeps `existingAvatarUrl`.
 */
export async function saveWelcomeProfile(
  client: WelcomeProfileWriter,
  input: {
    displayName: string
    photo: Blob | null
    existingAvatarUrl: string | null
  },
  prepare: (file: Blob) => Promise<{ blob: Blob; mimetype: string }> = prepareAvatar,
): Promise<OwnProfile> {
  const name = input.displayName.trim()
  if (name.length < 1 || name.length > 64) {
    throw new WelcomeProfileError('Enter a name between 1 and 64 characters.')
  }

  let prepared: { blob: Blob; mimetype: string } | null = null
  if (input.photo) {
    if (input.photo.size < 1) {
      throw new WelcomeProfileError('Could not read that photo. Try another.')
    }
    if (input.photo.size > MAX_PHOTO_BYTES) {
      throw new WelcomeProfileError('Photo must be under 8 MB.')
    }
    try {
      prepared = await prepare(input.photo)
    } catch (err) {
      if (err instanceof WelcomeProfileError) throw err
      throw new WelcomeProfileError('Could not read that photo. Try another.')
    }
    if (prepared.blob.size < 1) {
      throw new WelcomeProfileError('Could not read that photo. Try another.')
    }
  }

  await client.ensureProfileRoom(name)
  await client.setDisplayName(name)
  const avatarUrl = prepared
    ? await client.setAvatar(prepared.blob, prepared.mimetype)
    : input.existingAvatarUrl
  const profile: OwnProfile = { userId: client.userId, displayName: name, avatarUrl }
  rememberOwnProfile(profile)
  return profile
}
