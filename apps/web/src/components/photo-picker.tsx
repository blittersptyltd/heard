'use client'

/** A photo button that opens the camera roll on iPhone and returns the picked files. */
export function PhotoPicker({
  id,
  testId,
  multiple = false,
  disabled,
  onPick,
}: {
  id: string
  testId?: string
  multiple?: boolean
  disabled?: boolean
  onPick: (files: File[]) => void
}) {
  return (
    <>
      <label
        htmlFor={id}
        aria-disabled={disabled}
        className="inline-flex h-10 cursor-pointer items-center rounded-full border border-gray-300 px-3 text-sm dark:border-gray-700"
      >
        Photo
      </label>
      <input
        id={id}
        data-testid={testId}
        type="file"
        accept="image/*"
        multiple={multiple}
        disabled={disabled}
        className="sr-only"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length) onPick(files)
        }}
      />
    </>
  )
}
