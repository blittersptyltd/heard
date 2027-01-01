'use client'
import { profileAccountType, saveAccountType } from '@/lib/client/profile-account'

import { readAccountType, type DeclaredAccountType } from '@/lib/account-type'
import { SettingsSection } from './workspace-layout'

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import {
  isAgentUserId,
  EMPTY_PROFILE_DETAILS,
  loadProfileDetails,
  saveProfileDetails,
  getPublicProfileRoom,
  isProfilePublic,
  profileDetailsSchema,
  uploadAttachment,
  downloadAttachment,
  mediaUploadLimit,
  type HeardClient,
  type Attachment,
  type UploadInput,
} from '@heard/core'
import { prepareVideo } from '@/lib/client/videos'
import { AttachmentVideo } from './attachment-video'

type Media = Attachment | UploadInput | null
const isUpload = (media: Exclude<Media, null>): media is UploadInput => 'blob' in media

export interface ProfileEditorHandle {
  proposeBio: (bio: string) => void
  save: () => Promise<boolean>
}

interface ProfileEditorProps {
  heard: HeardClient
  onBusyChange?: (busy: boolean) => void
  onReadyChange?: (ready: boolean) => void
}

export const ProfileEditor = forwardRef<ProfileEditorHandle, ProfileEditorProps>(
  function ProfileEditor({ heard, onBusyChange, onReadyChange }, ref) {
    const [kind, setKind] = useState<DeclaredAccountType>()
    const [kindDirty, setKindDirty] = useState(false)
    const [bio, setBio] = useState('')
    const [intro, setIntro] = useState<Media>(null)
    const [share, setShare] = useState(false)
    const [loaded, setLoaded] = useState(false)
    const [dirty, setDirty] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [retry, setRetry] = useState(0)
    useEffect(() => onBusyChange?.(busy), [busy, onBusyChange])
    useEffect(() => onReadyChange?.(loaded), [loaded, onReadyChange])
    useEffect(() => {
      let active = true
      async function load() {
        try {
          const id = await heard.ensureProfileRoom()
          const publicRoom = getPublicProfileRoom(heard.matrix)
          const [value, publicValue] = await Promise.all([
            loadProfileDetails(heard.matrix, id, { fresh: true }),
            publicRoom
              ? loadProfileDetails(heard.matrix, publicRoom.roomId, { fresh: true })
              : EMPTY_PROFILE_DETAILS,
          ])
          if (!active) return
          setKind(profileAccountType(heard.matrix.getRoom(id)))
          setKindDirty(false)
          setBio(value.bio)
          setIntro(value.intro)
          setShare(!!(publicValue.bio || publicValue.intro))
          setDirty(false)
          setLoaded(true)
          setError('')
        } catch {
          if (active) setError('Could not load your introduction. Try again.')
        }
      }
      void load()
      return () => {
        active = false
      }
    }, [heard, retry])
    async function pick(file: File) {
      setBusy(true)
      setError('')
      try {
        const video = await prepareVideo(file, await mediaUploadLimit(heard.matrix))
        if ((video.duration ?? 0) > 60_000)
          throw new Error('Choose an introduction up to one minute long.')
        setIntro(video)
        setDirty(true)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not read this video.')
      } finally {
        setBusy(false)
      }
    }
    async function forRoom(media: Media, roomId: string): Promise<Attachment | null> {
      if (!media) return null
      const room = heard.matrix.getRoom(roomId)
      if (!room) throw new Error('Profile is not ready.')
      if (isUpload(media)) return uploadAttachment(heard.matrix, room, media)
      if (room.hasEncryptionStateEvent() === !!media.file) return media
      // A public copy is a new upload, never a leaked decryption key from the private room.
      const blob = await downloadAttachment(heard.matrix, media)
      const thumb = media.thumbnail ? await downloadAttachment(heard.matrix, media.thumbnail) : null
      return uploadAttachment(heard.matrix, room, {
        blob,
        mimetype: media.info.mimetype,
        duration: media.info.duration,
        width: media.info.w,
        height: media.info.h,
        ...(thumb
          ? {
              thumbnail: {
                blob: thumb,
                mimetype: thumb.type,
                width: media.thumbnail?.info.w ?? 640,
                height: media.thumbnail?.info.h ?? 640,
              },
            }
          : {}),
      })
    }
    async function save(): Promise<boolean> {
      if (!dirty && !kindDirty) return true
      setBusy(true)
      setError('')
      try {
        const id = await heard.ensureProfileRoom()
        if (kindDirty) {
          const publicRoom = getPublicProfileRoom(heard.matrix)
          if (publicRoom) await saveAccountType(heard.matrix, publicRoom.roomId, kind)
          await saveAccountType(heard.matrix, id, kind)
          setKindDirty(false)
        }
        if (!dirty) return true
        const details = profileDetailsSchema.parse({
          version: 1,
          bio: bio.trim(),
          intro: await forRoom(intro, id),
        })
        const previous = await loadProfileDetails(heard.matrix, id, { fresh: true })
        const publicRoom = getPublicProfileRoom(heard.matrix)
        const publiclyShared = !!publicRoom && share && isProfilePublic(heard.matrix)
        if (publicRoom) {
          await saveProfileDetails(
            heard.matrix,
            publicRoom.roomId,
            publiclyShared
              ? profileDetailsSchema.parse({
                  ...details,
                  intro: await forRoom(intro, publicRoom.roomId),
                })
              : EMPTY_PROFILE_DETAILS,
            publiclyShared && details.bio !== previous.bio,
          )
        }
        await saveProfileDetails(heard.matrix, id, details, !publiclyShared)
        setIntro(details.intro)
        setDirty(false)
        return true
      } catch {
        setError('Could not finish saving your profile. Try again.')
        return false
      } finally {
        setBusy(false)
      }
    }
    useImperativeHandle(ref, () => ({
      save,
      proposeBio(value: string) {
        setBio(value)
        setDirty(true)
      },
    }))
    return (
      <SettingsSection
        title="Your introduction"
        description="Tell your people a little about yourself. Saving a changed bio also shares it as a post."
        layout="split"
      >
        {!loaded ? (
          <>
            <p role="alert">{error || 'Loading introduction…'}</p>
            {error && (
              <button type="button" onClick={() => setRetry(retry + 1)}>
                Try again
              </button>
            )}
          </>
        ) : (
          <div className="space-y-4">
            {!isAgentUserId(heard.userId) && (
              <label className="block text-sm">
                Account type
                <select
                  className="my-2 block min-h-11 w-full rounded-lg border border-gray-300 bg-background px-3 text-base dark:border-gray-700"
                  value={kind ?? 'person'}
                  disabled={busy}
                  onChange={(e) => {
                    setKind(readAccountType(e.target.value))
                    setKindDirty(true)
                  }}
                >
                  <option value="person">Personal</option>
                  <option value="automated">Automated</option>
                  <option value="organisation">Organisation</option>
                  <option value="group">Group</option>
                </select>
                <span className="text-muted-foreground">
                  Personal accounts have no badge. Other types appear on your profile and posts,
                  including on the Fediverse when your profile is public.
                </span>
              </label>
            )}
            <label className="block text-sm">
              About me
              <textarea
                data-testid="profile-bio-input"
                maxLength={500}
                value={bio}
                disabled={busy}
                onChange={(e) => {
                  setBio(e.target.value)
                  setDirty(true)
                }}
                className="mt-2 min-h-28 w-full rounded-lg border border-gray-300 p-3 dark:border-gray-700"
              />
            </label>
            <p className="text-xs text-gray-500">{bio.length}/500 characters</p>
            <fieldset disabled={busy} className="space-y-3">
              <legend className="text-sm font-medium">Intro video</legend>
              <p className="text-xs text-gray-500">
                Up to one minute and 24 MB. Record on your phone or choose a video.
              </p>
              <input
                aria-label="Choose intro video"
                type="file"
                accept="video/mp4,video/quicktime,video/webm,.mov,.mp4,.webm"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void pick(f)
                }}
              />
              {intro && (
                <>
                  <MediaPreview heard={heard} media={intro} />
                  <button
                    type="button"
                    className="text-sm underline"
                    onClick={() => {
                      setIntro(null)
                      setDirty(true)
                    }}
                  >
                    Remove intro video
                  </button>
                </>
              )}
              {isProfilePublic(heard.matrix) ? (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={share}
                    onChange={(e) => {
                      setShare(e.target.checked)
                      setDirty(true)
                    }}
                  />
                  Also show this introduction and bio update posts on my public profile. Anyone can
                  view or save them. Existing posts remain if you turn this off.
                </label>
              ) : (
                <p className="text-xs text-gray-500">
                  Only your connections can see your introduction. Public sharing is off.
                </p>
              )}
            </fieldset>
            {error && (
              <p role="alert" className="text-sm text-red-600">
                {error}
              </p>
            )}
          </div>
        )}
      </SettingsSection>
    )
  },
)

function MediaPreview({ heard, media }: { heard: HeardClient; media: Exclude<Media, null> }) {
  const player = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (!isUpload(media)) return
    const src = URL.createObjectURL(media.blob)
    if (player.current) player.current.src = src
    return () => URL.revokeObjectURL(src)
  }, [media])
  return isUpload(media) ? (
    <video
      ref={player}
      controls
      playsInline
      preload="metadata"
      className="max-h-60 w-full rounded-lg"
    />
  ) : (
    <AttachmentVideo heard={heard} attachment={media} />
  )
}
