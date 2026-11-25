'use client'

import { useId } from 'react'
import { setPreviewPosition, usePreviewPosition } from '@/lib/client/preview-position'

export function PreviewPositionSelector() {
  const position = usePreviewPosition()
  const id = useId()
  return (
    <fieldset className="mt-5 border-t border-gray-200 pt-4 dark:border-gray-800">
      <legend className="px-1 text-sm font-medium">Post preview position</legend>
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-900">
        {(['left', 'center', 'right'] as const).map((value) => (
          <label key={value} className="relative cursor-pointer">
            <input
              type="radio"
              name={`preview-position-${id}`}
              checked={position === value}
              value={value}
              onChange={() => setPreviewPosition(value)}
              className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0"
            />
            <span className="flex min-h-11 items-center justify-center gap-2 rounded-lg text-sm text-gray-600 peer-checked:bg-white peer-checked:font-medium peer-checked:text-gray-900 peer-checked:shadow-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-indigo-500 dark:text-gray-300 dark:peer-checked:bg-gray-700 dark:peer-checked:text-white">
              <svg
                aria-hidden="true"
                width="20"
                height="16"
                viewBox="0 0 20 16"
                fill="none"
                stroke="currentColor"
              >
                <rect x="1" y="1" width="18" height="14" rx="2" />
                <rect
                  x={value === 'left' ? 3 : value === 'center' ? 7 : 11}
                  y="3"
                  width="6"
                  height="10"
                  rx="1"
                  fill="currentColor"
                  stroke="none"
                />
              </svg>
              {value === 'center' ? 'Centre' : value === 'left' ? 'Left' : 'Right'}
            </span>
          </label>
        ))}
      </div>
      <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">
        On larger screens, cards flow around the selected post. Mobile posts stay inline. Your
        choice is saved in this browser.
      </p>
    </fieldset>
  )
}
