'use client'

import Image from 'next/image'
import { useEffect, useRef, useState } from 'react'

const svgType = 'image/svg+xml'
const formats = ['image/png', 'image/jpeg', 'image/webp', svgType]
const isSvg = (file: File) => file.type.split(';')[0] === svgType || /\.svg$/i.test(file.name)

async function svgLogo(file: File) {
  // Standalone SVG images cannot inherit page fonts. Set live lettering before
  // rasterisation, keeping the detached document out of the page.
  const source = await file.text()
  if (!/<(?:[\w.-]+:)?text[\s>]/i.test(source)) return file.slice(0, file.size, svgType)
  const doc = new DOMParser().parseFromString(source, svgType)
  const root = doc.documentElement
  if (!(root instanceof SVGSVGElement))
    throw Error('Could not read this image. Try a different file.')
  for (const node of root.querySelectorAll<SVGElement>('text, tspan, textPath')) {
    if (node instanceof SVGElement)
      node.style.setProperty('font-family', 'Arial, Helvetica, sans-serif', 'important')
  }
  return new Blob([new XMLSerializer().serializeToString(root)], { type: svgType })
}

async function readLogo(file: File) {
  if (file.size > 2_000_000) throw Error('Choose an image no larger than 2 MB.')
  if (isSvg(file)) {
    // Decode as an isolated image, never as page markup. Persist only the PNG.
    const url = URL.createObjectURL(await svgLogo(file))
    try {
      const image = new window.Image()
      image.src = url
      await image.decode()
      if (!image.naturalWidth || !image.naturalHeight)
        throw Error('Choose an SVG with a visible size.')
      return logoPng(image, image.naturalWidth, image.naturalHeight)
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  if (!formats.includes(file.type)) throw Error('Choose an SVG, PNG, JPEG or WebP image.')
  const image = await createImageBitmap(file)
  try {
    return logoPng(image, image.width, image.height)
  } finally {
    image.close()
  }
}

function logoPng(image: CanvasImageSource, sourceWidth: number, sourceHeight: number) {
  // Fit wide and tall logos without cropping their edges. The welcome page uses a circle.
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const scale = 96 / Math.max(sourceWidth, sourceHeight)
  const width = sourceWidth * scale
  const height = sourceHeight * scale
  const context = canvas.getContext('2d')
  if (!context) throw Error('Could not prepare this image.')
  context.drawImage(image, (96 - width) / 2, (96 - height) / 2, width, height)
  const data = canvas.toDataURL('image/png')
  if (data.length > 48000) throw Error('Try a simpler logo or a smaller image.')
  return data
}

export function ServerLogoField({
  logo,
  onChange,
  onBusy,
}: {
  logo: string
  onChange: (value: string) => void
  onBusy: (value: boolean) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const choose = useRef<HTMLButtonElement>(null)
  const [dragging, setDragging] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const processing = useRef(false)

  async function select(files: FileList | File[]) {
    if (processing.current || !files.length) return
    if (files.length !== 1) return setError('Choose just one image for your logo.')
    processing.current = true
    setLoading(true)
    onBusy(true)
    setError('')
    try {
      onChange(await readLogo(files[0]!))
    } catch (err) {
      setError(
        err instanceof Error && !(err instanceof DOMException)
          ? err.message
          : 'Could not read this image. Try a different file.',
      )
    } finally {
      processing.current = false
      setLoading(false)
      onBusy(false)
    }
  }

  useEffect(() => {
    function paste(event: ClipboardEvent) {
      const data = event.clipboardData
      if (!data) return
      if (Array.from(data.files).some((file) => file.type.startsWith('image/') || isSvg(file))) {
        event.preventDefault()
        void select(data.files)
      } else if (data.types.includes(svgType)) {
        const svg = data.getData(svgType)
        if (!svg) return
        event.preventDefault()
        void select([new File([svg], 'logo.svg', { type: svgType })])
      }
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  })

  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-medium text-gray-700 dark:text-gray-200">
        Server logo (optional)
      </legend>
      <input
        hidden
        ref={input}
        type="file"
        accept={[...formats, '.svg'].join(',')}
        onChange={(e) => {
          const files = e.currentTarget.files
          if (files) void select(files)
          // The selected state lives in the preview. Allow choosing the same file again.
          e.currentTarget.value = ''
        }}
      />
      <div
        className={
          'mt-2 flex flex-wrap items-center gap-3 rounded-xl border border-dashed p-3 ' +
          (dragging ? 'border-current bg-gray-500/15' : 'border-gray-400 dark:border-gray-600')
        }
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            setDragging(true)
          }
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
            setDragging(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          void select(e.dataTransfer.files)
        }}
      >
        <button
          ref={choose}
          type="button"
          disabled={loading}
          aria-label={logo ? 'Change logo' : 'Choose logo'}
          aria-describedby="logo-hint"
          className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-4 disabled:opacity-60"
          onClick={() => input.current?.click()}
        >
          {logo ? (
            <Image
              unoptimized
              src={logo}
              alt="Server logo preview"
              width={48}
              height={48}
              className="shrink-0 rounded-full bg-gray-500/10"
            />
          ) : (
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-gray-500/15">
              <svg
                aria-hidden="true"
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
              </svg>
            </span>
          )}
          <span className="min-w-0 text-sm">
            <span className="block font-medium underline underline-offset-4">
              {loading
                ? 'Preparing…'
                : dragging
                  ? 'Drop image here'
                  : logo
                    ? 'Change logo'
                    : 'Choose logo'}
            </span>
            {!logo && (
              <span className="mt-1 block text-gray-600 dark:text-gray-300">
                Drop or paste an image here
              </span>
            )}
          </span>
        </button>
        {logo && (
          <button
            type="button"
            className="settings-button"
            disabled={loading}
            onClick={() => {
              onChange('')
              setError('')
              choose.current?.focus()
            }}
          >
            Remove
          </button>
        )}
      </div>
      <p id="logo-hint" className="mt-1.5 text-xs text-gray-600 dark:text-gray-400">
        SVG, PNG, JPEG or WebP · up to 2 MB
      </p>
      <p role="status" className="sr-only">
        {loading ? 'Preparing logo' : logo ? 'Logo selected' : 'No logo selected'}
      </p>
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </fieldset>
  )
}
