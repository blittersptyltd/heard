'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { squareCrop } from '@/lib/client/images'
import { CreatePostDialog } from './create-post-dialog'

const action = 'min-h-11 rounded-full border border-gray-400/40 px-4 text-sm disabled:opacity-50'

export function HerdImageField({
  image,
  hasImage,
  disabled,
  saveImmediately = false,
  onImage,
  onRemove,
  children,
}: {
  image?: string | null
  hasImage: boolean
  disabled?: boolean
  saveImmediately?: boolean
  onImage(file: File): Promise<void>
  onRemove(): void | Promise<void>
  children?: ReactNode
}) {
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [source, setSource] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [uploading, setUploading] = useState(false)
  useEffect(
    () => () => {
      if (source) URL.revokeObjectURL(source)
    },
    [source],
  )
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview)
    },
    [preview],
  )
  const close = () => {
    setSource(null)
    setConfirmRemove(false)
    setError('')
    requestAnimationFrame(() => trigger.current?.focus())
  }
  return (
    <div className="space-y-2">
      <p className="text-sm">Community image (optional)</p>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-gray-400/30 bg-gray-500/10">
          {hasImage && (preview || image) ? (
            // eslint-disable-next-line @next/next/no-img-element -- local or authenticated preview
            <img
              src={preview || image || ''}
              alt="Community image preview"
              className="h-full w-full object-contain"
            />
          ) : (
            <span className="text-sm text-gray-500">No image</span>
          )}
        </div>
        <div className="min-w-0 flex-1 basis-44 space-y-3">
          {children}
          <div className="flex flex-wrap gap-2">
            <button
              ref={trigger}
              aria-haspopup="dialog"
              type="button"
              disabled={disabled}
              className={action}
              onClick={() => input.current?.click()}
            >
              {hasImage ? 'Change image' : 'Add image'}
            </button>
            {hasImage && (
              <button
                type="button"
                className={action}
                disabled={disabled}
                onClick={() => {
                  setError('')
                  setNotice('')
                  if (saveImmediately) setConfirmRemove(true)
                  else {
                    setPreview(null)
                    onRemove()
                  }
                }}
              >
                Remove
              </button>
            )}
          </div>
          {notice && (
            <p className="text-sm" role="status">
              {notice}
            </p>
          )}
          <p className="text-xs text-gray-500">
            Choose an image up to 10 MB. Crop it to a square before uploading.
          </p>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        aria-label="Community image"
        accept="image/*"
        className="hidden"
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          setNotice('')
          setError('')
          if (!file.type.startsWith('image/')) {
            setError('Choose an image file.')
            return
          }
          if (file.size > 10 * 1024 * 1024) {
            setError('Choose an image under 10 MB.')
            return
          }
          setSource(URL.createObjectURL(file))
        }}
      />
      {error && !confirmRemove && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {confirmRemove && (
        <CreatePostDialog
          hideTrigger
          openRequested
          onRequestClose={close}
          title="Remove community image?"
          context="This removes the current image from the community profile."
          className="post-audience-dialog"
          closeDisabled={uploading}
        >
          {() => (
            <div className="space-y-3">
              {error && (
                <p role="alert" className="text-sm text-red-600">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" disabled={uploading} className={action} onClick={close}>
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  className={action}
                  onClick={async () => {
                    setUploading(true)
                    setError('')
                    try {
                      await onRemove()
                      setPreview(null)
                      setNotice('Community image removed.')
                      close()
                    } catch {
                      setError('Could not remove the community image. Try again.')
                    } finally {
                      setUploading(false)
                    }
                  }}
                >
                  {uploading ? 'Removing…' : 'Remove image'}
                </button>
              </div>
            </div>
          )}
        </CreatePostDialog>
      )}
      <CreatePostDialog
        hideTrigger
        openRequested={Boolean(source)}
        onRequestClose={close}
        title="Crop community image"
        context={
          saveImmediately
            ? 'Save this crop as the community image. Other changes stay in the form.'
            : 'Adjust the square preview, then use this image.'
        }
        initialFocus="input"
        className="herd-image-dialog"
        closeDisabled={uploading}
      >
        {() =>
          source && (
            <HerdImageCrop
              source={source}
              saveImmediately={saveImmediately}
              onCancel={close}
              onSave={async (file) => {
                setUploading(true)
                try {
                  await onImage(file)
                  setPreview(URL.createObjectURL(file))
                  if (saveImmediately) setNotice('Community image saved.')
                  close()
                } finally {
                  setUploading(false)
                }
              }}
            />
          )
        }
      </CreatePostDialog>
    </div>
  )
}

function HerdImageCrop({
  source,
  saveImmediately,
  onSave,
  onCancel,
}: {
  source: string
  saveImmediately: boolean
  onSave(file: File): Promise<void>
  onCancel(): void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const [zoom, setZoom] = useState(1)
  const [x, setX] = useState(50)
  const [y, setY] = useState(50)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const img = new Image()
    img.onload = () => {
      if (active) setImage(img)
    }
    img.onerror = () => {
      if (active) setError('This image could not be opened. Try a JPG, PNG or WebP image.')
    }
    img.src = source
    return () => {
      active = false
    }
  }, [source])
  useEffect(() => {
    const context = canvas.current?.getContext('2d')
    if (!image || !context) return
    const side = Math.min(image.naturalWidth, image.naturalHeight) / zoom
    context.clearRect(0, 0, 512, 512)
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    const crop = squareCrop(
      image.naturalWidth,
      image.naturalHeight,
      zoom,
      ((image.naturalWidth - side) * x) / 100 + side / 2,
      ((image.naturalHeight - side) * y) / 100 + side / 2,
    )
    context.drawImage(image, crop.x, crop.y, crop.side, crop.side, 0, 0, 512, 512)
  }, [image, zoom, x, y])
  return (
    <div className="herd-image-crop space-y-4">
      <canvas
        ref={canvas}
        width={512}
        height={512}
        role="img"
        aria-label="Square crop preview"
        className="mx-auto block aspect-square w-full max-w-80 rounded-xl bg-gray-500/10"
      />
      <fieldset disabled={busy || !image} className="space-y-2">
        {[
          { label: 'Zoom', value: zoom, min: 1, max: 3, step: 0.01, set: setZoom },
          { label: 'Horizontal position', value: x, min: 0, max: 100, step: 1, set: setX },
          { label: 'Vertical position', value: y, min: 0, max: 100, step: 1, set: setY },
        ].map((control) => (
          <label key={control.label} className="block text-sm">
            {control.label}
            <input
              type="range"
              aria-label={control.label}
              min={control.min}
              max={control.max}
              step={control.step}
              value={control.value}
              onChange={(event) => control.set(Number(event.target.value))}
              className="block min-h-11 w-full"
            />
          </label>
        ))}
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={action} disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="heard-glass-action min-h-11 px-4 disabled:opacity-50"
          disabled={!image || busy}
          onClick={async () => {
            setBusy(true)
            setError('')
            try {
              const blob = await new Promise<Blob | null>((resolve) =>
                canvas.current!.toBlob(resolve, 'image/png'),
              )
              if (!blob) throw new Error('Could not prepare image.')
              await onSave(new File([blob], 'herd.png', { type: 'image/png' }))
            } catch {
              setError(
                saveImmediately
                  ? 'Could not save the community image. Try again.'
                  : 'Could not upload this image. Try again.',
              )
            } finally {
              setBusy(false)
            }
          }}
        >
          {saveImmediately ? (busy ? 'Saving…' : 'Save image') : busy ? 'Uploading…' : 'Use image'}
        </button>
      </div>
    </div>
  )
}
