'use client'

import { useId, useRef, useState } from 'react'
import { createAvatarCrop, type AvatarCrop, type LivenProfileProjection } from '@heard/core'

export function LivenProfilePreview({
  profile,
  imageUrl,
  busy = false,
  initialCrop,
  linked = false,
  error,
  onCancel,
  onApply,
}: {
  profile: LivenProfileProjection
  imageUrl: string | null
  initialCrop?: AvatarCrop | null
  linked?: boolean
  busy?: boolean
  error?: string | null
  onCancel: () => void
  onApply?: (crop: AvatarCrop | null) => Promise<void>
}) {
  const id = useId()
  const initialImage = profile.featuredImage
  const [zoom, setZoom] = useState(() =>
    initialCrop && initialImage
      ? Math.max(
          1,
          Math.min(
            4,
            Math.min(initialImage.width, initialImage.height) /
              (initialCrop.width * initialImage.width),
          ),
        )
      : 1,
  )
  const [horizontal, setHorizontal] = useState(
    initialCrop && initialCrop.width < 1 ? initialCrop.x / (1 - initialCrop.width) : 0.5,
  )
  const [vertical, setVertical] = useState(
    initialCrop && initialCrop.height < 1 ? initialCrop.y / (1 - initialCrop.height) : 0.5,
  )
  const [adjusting, setAdjusting] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [imageFailed, setImageFailed] = useState(false)
  const [applying, setApplying] = useState(false)
  const [applyError, setApplyError] = useState<string | null>(null)
  const drag = useRef<{ x: number; y: number; horizontal: number; vertical: number } | null>(null)
  const image = profile.featuredImage
  const crop = image
    ? createAvatarCrop(image.width, image.height, zoom, horizontal, vertical)
    : null
  const disabled = busy || applying
  const clamp = (value: number) => Math.max(0, Math.min(1, value))
  async function apply() {
    if (!onApply || disabled || (image && (!loaded || imageFailed))) return
    setApplying(true)
    setApplyError(null)
    try {
      await onApply(crop)
    } catch {
      setApplyError('Could not apply this profile. Please try again.')
    } finally {
      setApplying(false)
    }
  }
  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="w-full max-w-xl space-y-5"
      data-testid="liven-profile-preview"
    >
      <h2 id={`${id}-heading`} className="text-xl font-semibold">
        {linked ? 'Update your linked profile' : 'Use this profile on Heard'}
      </h2>
      <p className="text-sm text-gray-600 dark:text-gray-400">
        Your name and avatar are visible on your Heard account. Your description keeps its existing
        private audience.
      </p>
      {image && crop ? (
        <>
          <div
            className="mx-auto aspect-square w-full max-w-64 touch-none overflow-hidden rounded-full border border-gray-300 bg-gray-100 dark:border-gray-700 dark:bg-gray-800"
            role="img"
            aria-label="Circular avatar crop preview"
            onPointerDown={(event) => {
              if (disabled || !loaded || !adjusting) return
              event.currentTarget.setPointerCapture(event.pointerId)
              drag.current = { x: event.clientX, y: event.clientY, horizontal, vertical }
            }}
            onPointerMove={(event) => {
              if (!drag.current || disabled) return
              const size = event.currentTarget.getBoundingClientRect().width
              const travelX = size * (1 / crop.width - 1)
              const travelY = size * (1 / crop.height - 1)
              if (travelX > 0)
                setHorizontal(
                  clamp(drag.current.horizontal - (event.clientX - drag.current.x) / travelX),
                )
              if (travelY > 0)
                setVertical(
                  clamp(drag.current.vertical - (event.clientY - drag.current.y) / travelY),
                )
            }}
            onPointerUp={() => {
              drag.current = null
            }}
            onPointerCancel={() => {
              drag.current = null
            }}
            onLostPointerCapture={() => {
              drag.current = null
            }}
          >
            {imageUrl ? (
              <div className="relative h-full w-full">
                {/* eslint-disable-next-line @next/next/no-img-element -- authenticated original held in a local object URL */}
                <img
                  src={imageUrl}
                  alt=""
                  draggable={false}
                  onLoad={() => {
                    setLoaded(true)
                    setImageFailed(false)
                  }}
                  onError={() => {
                    setImageFailed(true)
                    setLoaded(false)
                  }}
                  style={{
                    position: 'absolute',
                    maxWidth: 'none',
                    width: `${100 / crop.width}%`,
                    height: `${100 / crop.height}%`,
                    left: `${(-100 * crop.x) / crop.width}%`,
                    top: `${(-100 * crop.y) / crop.height}%`,
                  }}
                />
              </div>
            ) : (
              <p className="p-8 text-center text-sm">Loading image…</p>
            )}
          </div>
          <button
            type="button"
            className="min-h-11 rounded-full border px-4"
            aria-expanded={adjusting}
            onClick={() => setAdjusting((value) => !value)}
          >
            {adjusting ? 'Done adjusting' : 'Adjust avatar'}
          </button>
          {adjusting ? (
            <p className="text-sm">Drag the image or use the controls to frame your avatar.</p>
          ) : null}
          <fieldset
            hidden={!adjusting}
            disabled={disabled || !loaded || imageFailed}
            className="space-y-2"
          >
            <legend className="sr-only">Avatar crop</legend>
            {(
              [
                ['Zoom', zoom, 1, 4, setZoom],
                ['Horizontal position', horizontal, 0, 1, setHorizontal],
                ['Vertical position', vertical, 0, 1, setVertical],
              ] as const
            ).map(([label, value, min, max, setter]) => (
              <label key={label} className="block text-base">
                {label}
                <input
                  aria-label={label}
                  className="block h-11 w-full"
                  type="range"
                  min={min}
                  max={max}
                  step="0.01"
                  value={value}
                  onChange={(event) => setter(Number(event.target.value))}
                />
              </label>
            ))}
            <button
              className="min-h-11 rounded-full border px-4"
              type="button"
              onClick={() => {
                setZoom(1)
                setHorizontal(0.5)
                setVertical(0.5)
              }}
            >
              Reset crop
            </button>
          </fieldset>
        </>
      ) : (
        <div className="flex items-center gap-3">
          <span className="flex h-20 w-20 items-center justify-center rounded-full bg-gray-200 text-2xl dark:bg-gray-800">
            {[...profile.displayName][0]}
          </span>
          <p className="text-sm">No featured image. Your avatar will use your initial.</p>
        </div>
      )}
      <div className="space-y-2 break-words">
        <h3 className="text-lg font-semibold">{profile.displayName}</h3>
        <p className="whitespace-pre-wrap">{profile.description || 'No description'}</p>
      </div>
      {error || applyError || imageFailed ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error || applyError || 'Could not load the image. Reopen the preview to try again.'}
        </p>
      ) : null}
      {!onApply ? (
        <p role="status" className="text-sm">
          Preview only. Your Heard profile has not changed.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={disabled}
          onClick={onCancel}
          className="min-h-11 rounded-full border px-5"
        >
          Cancel
        </button>
        {onApply ? (
          <button
            type="button"
            disabled={disabled || !!error || (!!image && (!loaded || imageFailed))}
            onClick={() => void apply()}
            className="min-h-11 rounded-full bg-stone-200 px-5 text-stone-900 disabled:opacity-50"
          >
            {applying ? 'Applying…' : linked ? 'Save changes' : 'Use this profile'}
          </button>
        ) : null}
      </div>
    </section>
  )
}
