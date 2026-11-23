'use client'

import { useEffect, useRef, useState } from 'react'
import {
  groupJoinMode,
  renameGroup,
  setGroupJoinMode,
  setHerdPublicHistory,
  type HeardClient,
} from '@heard/core'
import { directoryRequest, type DirectoryEntry } from '@/lib/client/group-directory'
import { prepareAvatar } from '@/lib/client/images'
import { useMediaUrl } from '@/lib/client/media'
import { SettingsSection } from '@/components/workspace-layout'
import { HerdTagsField } from './herd-tags'

export type GroupDetails = Omit<DirectoryEntry, 'roomId'>
export const DEFAULT_GROUP_DETAILS: GroupDetails = {
  name: '',
  description: '',
  tags: [],
  imageMxc: null,
  listed: false,
  joinMode: 'approval',
}
/** New herds start public: findable in Herds search, open to join, unencrypted. */
export const NEW_HERD_DETAILS: GroupDetails = {
  ...DEFAULT_GROUP_DETAILS,
  listed: true,
  joinMode: 'open',
}

export function GroupDetailsFields({
  value,
  onChange,
  onImage,
  busy = false,
  encrypted = false,
}: {
  value: GroupDetails
  onChange(value: GroupDetails): void
  onImage(file: File): Promise<void>
  busy?: boolean
  /** Whether posts in this herd are end-to-end encrypted. */
  encrypted?: boolean
}) {
  return (
    <div className="space-y-4">
      <label className="block text-sm">
        Description
        <textarea
          aria-label="Herd description"
          maxLength={1000}
          value={value.description}
          onChange={(e) => onChange({ ...value, description: e.target.value })}
          className="mt-2 min-h-24 w-full rounded-lg border bg-transparent p-3"
        />
      </label>
      <HerdTagsField
        value={value.tags}
        disabled={busy}
        onChange={(tags) => onChange({ ...value, tags })}
      />
      <label className="block text-sm">
        Herd image (optional)
        <input
          aria-label="Herd image"
          type="file"
          accept="image/*"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void onImage(file)
            e.target.value = ''
          }}
          className="mt-2 block min-h-11 w-full min-w-0 text-sm file:mr-3 file:min-h-11 file:rounded-full file:border file:border-gray-500/40 file:bg-transparent file:px-4 file:text-inherit"
        />
      </label>
      {value.imageMxc && (
        <button
          type="button"
          className="text-sm underline"
          onClick={() => onChange({ ...value, imageMxc: null })}
        >
          Remove herd image
        </button>
      )}
      <label className="block text-sm">
        Visibility
        <select
          aria-label="Herd visibility"
          value={value.listed ? 'listed' : 'private'}
          onChange={(e) => onChange({ ...value, listed: e.target.value === 'listed' })}
          className="mt-2 w-full rounded-lg border bg-transparent p-3"
        >
          <option value="listed">Public — anyone signed in can find it and read its posts</option>
          <option value="private">Private — invitation or link only</option>
        </select>
      </label>
      <label className="block text-sm">
        Joining
        <select
          aria-label="Herd joining"
          value={value.joinMode}
          onChange={(e) =>
            onChange({ ...value, joinMode: e.target.value === 'open' ? 'open' : 'approval' })
          }
          className="mt-2 w-full rounded-lg border bg-transparent p-3"
        >
          <option value="approval">An admin approves requests</option>
          <option value="open">Anyone with access to the link can join</option>
        </select>
      </label>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Listed names, descriptions and images are visible to signed-in members. Herd images are
        shared metadata.{' '}
        {encrypted
          ? 'Posts are end-to-end encrypted and only herd members can read them.'
          : value.listed
            ? 'Posts are not end-to-end encrypted. Anyone signed in can read them in the Herds feed; only members can post, like and comment.'
            : 'Only herd members see posts in the app. Posts are not end-to-end encrypted.'}
      </p>
    </div>
  )
}
export async function uploadGroupImage(heard: HeardClient, file: File): Promise<string> {
  if (file.size > 10 * 1024 * 1024) throw new Error('Choose an image under 10 MB.')
  const image = await prepareAvatar(file)
  const result = await heard.matrix.uploadContent(image.blob, {
    type: image.mimetype,
    name: 'herd.jpg',
    includeFilename: false,
  })
  return result.content_uri
}
export function GroupDirectorySettings({
  heard,
  roomId,
  name,
  id,
}: {
  heard: HeardClient
  roomId: string
  name: string
  id?: string
}) {
  const form = useRef<HTMLFormElement>(null)
  const saving = useRef(false)
  const [value, setValue] = useState<GroupDetails | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const room = heard.matrix.getRoom(roomId)
  const mode = room ? groupJoinMode(room) : 'approval'
  const image = useMediaUrl(heard, value?.imageMxc ?? null, 512)
  useEffect(() => {
    if (saving.current) return
    let active = true
    directoryRequest(heard, `?roomId=${encodeURIComponent(roomId)}`)
      .then(({ entry }) => {
        if (active) setValue({ ...(entry ?? DEFAULT_GROUP_DETAILS), name, joinMode: mode })
      })
      .catch(() => {
        if (active) setMessage('Could not load herd details. Reload to try again.')
      })
    return () => {
      active = false
    }
  }, [heard, roomId, name, mode])
  async function save() {
    if (!value || !form.current?.reportValidity()) return
    saving.current = true
    setBusy(true)
    setMessage('')
    try {
      // Removing a listing takes effect before any room configuration changes.
      if (!value.listed) await directoryRequest(heard, '', { ...value, roomId })
      await renameGroup(heard.matrix, roomId, value.name.trim())
      await setGroupJoinMode(heard.matrix, roomId, value.joinMode)
      // A listed, unencrypted herd is readable before joining; making it private stops that.
      if (room && !room.hasEncryptionStateEvent())
        await setHerdPublicHistory(heard.matrix, roomId, value.listed)
      await directoryRequest(heard, '', { ...value, roomId })
      setMessage('Herd details saved.')
    } catch {
      setMessage('Could not save all herd details. Try again.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return (
    <SettingsSection
      id={id}
      title="Discovery and privacy"
      description="Choose how people find and join this herd."
    >
      {value && (
        <form
          ref={form}
          className="workspace-form space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          {image && value.imageMxc && (
            // eslint-disable-next-line @next/next/no-img-element -- authenticated object URL
            <img src={image} alt="Herd" className="h-28 w-full rounded-lg object-cover" />
          )}
          <label className="block text-sm">
            Herd name
            <input
              aria-label="Directory herd name"
              maxLength={64}
              value={value.name}
              onChange={(e) => setValue({ ...value, name: e.target.value })}
              className="mt-2 w-full rounded-lg border bg-transparent p-3"
            />
          </label>
          <GroupDetailsFields
            value={value}
            onChange={setValue}
            busy={busy}
            encrypted={Boolean(room?.hasEncryptionStateEvent())}
            onImage={async (file) => {
              setBusy(true)
              try {
                const imageMxc = await uploadGroupImage(heard, file)
                setValue((old) => (old ? { ...old, imageMxc } : old))
              } catch {
                setMessage('Could not upload herd image.')
              } finally {
                setBusy(false)
              }
            }}
          />
          <button
            type="submit"
            disabled={busy || !value.name.trim()}
            className="heard-glass-action px-4 py-2 disabled:opacity-50"
          >
            Save herd details
          </button>
        </form>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </SettingsSection>
  )
}
