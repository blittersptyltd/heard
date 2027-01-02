'use client'

import { useRef, useState, type PointerEvent } from 'react'
import { GROUP_CHAT_NAME_MAX } from '@heard/core'
import { squareCrop, type SquareCrop } from '@/lib/client/images'

export interface PictureDraft {
  file: File
  /** Object URL for the preview. */
  src: string
  width: number
  height: number
  zoom: number
  centreX: number
  centreY: number
}

export function draftCrop(draft: PictureDraft): SquareCrop {
  return squareCrop(draft.width, draft.height, draft.zoom, draft.centreX, draft.centreY)
}

/** Still photos only: animated GIFs and videos are refused. */
export function acceptablePicture(file: File): string | null {
  if (!file.type.startsWith('image/') || file.type === 'image/gif')
    return 'Choose a still photo (JPEG, PNG, WebP or HEIC).'
  if (file.size > 10 * 1024 * 1024) return 'Choose an image under 10 MB.'
  return null
}

const FRAME = 176

/** Drag to position and a zoom slider; the circle shows what the group picture keeps. */
function PictureCrop({
  draft,
  onChange,
}: {
  draft: PictureDraft
  onChange: (draft: PictureDraft) => void
}) {
  const crop = draftCrop(draft)
  const scale = FRAME / crop.side
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null)
  function onDown(event: PointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      cx: crop.x + crop.side / 2,
      cy: crop.y + crop.side / 2,
    }
  }
  function onMove(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current) return
    const next = squareCrop(
      draft.width,
      draft.height,
      draft.zoom,
      drag.current.cx - (event.clientX - drag.current.x) / scale,
      drag.current.cy - (event.clientY - drag.current.y) / scale,
    )
    onChange({ ...draft, centreX: next.x + next.side / 2, centreY: next.y + next.side / 2 })
  }
  return (
    <div className="flex flex-col items-center gap-3">
      <div
        data-testid="group-picture-crop"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        style={{ width: FRAME, height: FRAME }}
        className="relative cursor-grab touch-none overflow-hidden rounded-full bg-gray-200 ring-4 ring-indigo-600/30 select-none active:cursor-grabbing dark:bg-gray-800"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL preview */}
        <img
          src={draft.src}
          alt="Group chat picture preview"
          draggable={false}
          style={{
            position: 'absolute',
            maxWidth: 'none',
            width: draft.width * scale,
            height: draft.height * scale,
            left: -crop.x * scale,
            top: -crop.y * scale,
          }}
        />
      </div>
      <label className="flex w-full max-w-60 items-center gap-3 text-sm">
        Zoom
        <input
          type="range"
          min={1}
          max={4}
          step={0.05}
          value={draft.zoom}
          onChange={(event) => onChange({ ...draft, zoom: Number(event.target.value) })}
          className="min-h-11 flex-1 accent-indigo-600"
        />
      </label>
      <p className="text-xs text-gray-600 dark:text-gray-400">Drag the photo to position it.</p>
    </div>
  )
}

/** Step 2 of a new group chat: an optional still picture (cropped to a circle) and a required name. */
export function GroupDetailsStep({
  name,
  onName,
  picture,
  onPicture,
  memberNames,
  nameId,
  busy = false,
}: {
  name: string
  onName: (name: string) => void
  picture: PictureDraft | null
  onPicture: (picture: PictureDraft | null) => void
  memberNames: string[]
  nameId: string
  busy?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState('')

  async function pick(file: File) {
    const refusal = acceptablePicture(file)
    if (refusal) {
      setProblem(refusal)
      return
    }
    setProblem('')
    const src = URL.createObjectURL(file)
    const size = await new Promise<{ width: number; height: number } | null>((resolve) => {
      const img = new Image()
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
      img.onerror = () => resolve(null)
      img.src = src
    })
    if (!size || !size.width || !size.height) {
      URL.revokeObjectURL(src)
      setProblem('That file could not be read as a photo.')
      return
    }
    onPicture({ file, src, ...size, zoom: 1, centreX: size.width / 2, centreY: size.height / 2 })
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col items-center gap-3">
        {picture ? (
          <PictureCrop draft={picture} onChange={onPicture} />
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => input.current?.click()}
            className="flex h-28 w-28 flex-col items-center justify-center gap-1 rounded-full border-2 border-dashed border-gray-300 text-sm text-gray-600 hover:bg-gray-500/10 dark:border-gray-700 dark:text-gray-400"
          >
            <svg
              aria-hidden="true"
              width="28"
              height="28"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
              <circle cx="12" cy="13" r="3.5" />
            </svg>
            <span>
              Add <span className="sr-only">group chat </span>picture
            </span>
          </button>
        )}
        <div className="flex gap-2">
          {picture && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => input.current?.click()}
                className="min-h-11 rounded-full border border-gray-300 px-4 text-sm dark:border-gray-700"
              >
                Change picture
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onPicture(null)}
                className="min-h-11 rounded-full border border-gray-300 px-4 text-sm dark:border-gray-700"
              >
                Remove picture
              </button>
            </>
          )}
        </div>
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
          data-testid="group-picture-input"
          aria-label="Group chat picture"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void pick(file)
          }}
        />
        <p className="text-xs text-gray-600 dark:text-gray-400">Optional. Still photos only.</p>
        {problem && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {problem}
          </p>
        )}
      </div>
      <div>
        <label htmlFor={nameId} className="block text-sm font-medium">
          Group chat name
        </label>
        <input
          id={nameId}
          value={name}
          onChange={(event) => onName(event.target.value)}
          maxLength={GROUP_CHAT_NAME_MAX}
          required
          autoComplete="off"
          aria-describedby={`${nameId}-count`}
          className="mt-2 h-11 w-full rounded-xl border border-gray-300 bg-transparent px-3 text-base dark:border-gray-700"
        />
        <p
          id={`${nameId}-count`}
          className="mt-1 text-right text-xs text-gray-600 dark:text-gray-400"
        >
          {name.length}/{GROUP_CHAT_NAME_MAX}
        </p>
      </div>
      <p data-testid="group-members-summary" className="text-sm text-gray-600 dark:text-gray-400">
        With you and {memberNames.length === 1 ? memberNames[0] : `${memberNames.length} others`}
        {memberNames.length > 1 ? `: ${memberNames.join(', ')}` : ''}
      </p>
    </div>
  )
}
