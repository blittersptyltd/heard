'use client'

import { useEffect, useRef, useState } from 'react'
import { groupJoinMode, renameGroup, setGroupJoinMode, type HeardClient } from '@heard/core'
import { directoryRequest, type DirectoryEntry } from '@/lib/client/group-directory'
import { prepareAvatar } from '@/lib/client/images'
import { useMediaUrl } from '@/lib/client/media'
import { SettingsSection } from '@/components/workspace-layout'

export type GroupDetails = Omit<DirectoryEntry, 'roomId'>
export const DEFAULT_GROUP_DETAILS: GroupDetails = {
  name: '',
  description: '',
  imageMxc: null,
  listed: false,
  joinMode: 'approval',
}

export function GroupDetailsFields({
  value,
  onChange,
  onImage,
  busy = false,
}: {
  value: GroupDetails
  onChange(value: GroupDetails): void
  onImage(file: File): Promise<void>
  busy?: boolean
}) {
  return (
    <div className="space-y-4">
      <label className="block text-sm">
        Description
        <textarea
          aria-label="Group description"
          maxLength={1000}
          value={value.description}
          onChange={(e) => onChange({ ...value, description: e.target.value })}
          className="mt-2 min-h-24 w-full rounded-lg border bg-transparent p-3"
        />
      </label>
      <label className="block text-sm">
        Group image (optional)
        <input
          aria-label="Group image"
          type="file"
          accept="image/*"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void onImage(file)
            e.target.value = ''
          }}
          className="mt-2 block w-full text-sm"
        />
      </label>
      {value.imageMxc && (
        <button
          type="button"
          className="text-sm underline"
          onClick={() => onChange({ ...value, imageMxc: null })}
        >
          Remove group image
        </button>
      )}
      <label className="block text-sm">
        Visibility
        <select
          aria-label="Group visibility"
          value={value.listed ? 'listed' : 'private'}
          onChange={(e) => onChange({ ...value, listed: e.target.value === 'listed' })}
          className="mt-2 w-full rounded-lg border bg-transparent p-3"
        >
          <option value="private">Private — invitation or link only</option>
          <option value="listed">Listed — appear in Discover groups</option>
        </select>
      </label>
      <label className="block text-sm">
        Joining
        <select
          aria-label="Group joining"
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
      <p className="text-xs text-gray-500">
        Listed names, descriptions and images are visible to signed-in members. Group images are
        shared metadata. Posts remain encrypted and only group members can read them.
      </p>
    </div>
  )
}
export async function uploadGroupImage(heard: HeardClient, file: File): Promise<string> {
  if (file.size > 10 * 1024 * 1024) throw new Error('Choose an image under 10 MB.')
  const image = await prepareAvatar(file)
  const result = await heard.matrix.uploadContent(image.blob, {
    type: image.mimetype,
    name: 'group.jpg',
    includeFilename: false,
  })
  return result.content_uri
}
export function GroupDirectorySettings({
  heard,
  roomId,
  name,
}: {
  heard: HeardClient
  roomId: string
  name: string
}) {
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
        if (active) setMessage('Could not load group details. Reload to try again.')
      })
    return () => {
      active = false
    }
  }, [heard, roomId, name, mode])
  async function save() {
    if (!value) return
    saving.current = true
    setBusy(true)
    setMessage('')
    try {
      // Removing a listing takes effect before any room configuration changes.
      if (!value.listed) await directoryRequest(heard, '', { ...value, roomId })
      await renameGroup(heard.matrix, roomId, value.name.trim())
      await setGroupJoinMode(heard.matrix, roomId, value.joinMode)
      await directoryRequest(heard, '', { ...value, roomId })
      setMessage('Group details saved.')
    } catch {
      setMessage('Could not save all group details. Try again.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return (
    <SettingsSection
      title="Discovery and privacy"
      description="Choose how people find and join this group. Posts remain private to members."
    >
      {value && (
        <div className="workspace-form space-y-4">
          {image && value.imageMxc && (
            // eslint-disable-next-line @next/next/no-img-element -- authenticated object URL
            <img src={image} alt="Group" className="h-28 w-full rounded-lg object-cover" />
          )}
          <label className="block text-sm">
            Group name
            <input
              aria-label="Directory group name"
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
            onImage={async (file) => {
              setBusy(true)
              try {
                const imageMxc = await uploadGroupImage(heard, file)
                setValue((old) => (old ? { ...old, imageMxc } : old))
              } catch {
                setMessage('Could not upload group image.')
              } finally {
                setBusy(false)
              }
            }}
          />
          <button
            type="button"
            disabled={busy || !value.name.trim()}
            onClick={() => void save()}
            className="rounded-full bg-gray-900 px-4 py-2 text-white disabled:opacity-50 dark:bg-white dark:text-gray-900"
          >
            Save group details
          </button>
        </div>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </SettingsSection>
  )
}
