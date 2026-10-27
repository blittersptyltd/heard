'use client'

import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { approveDevice, type HeardClient } from '@heard/core'
import {
  approvalRequest,
  useDeviceRequests,
  type ApprovalRequest,
} from '@/lib/client/device-requests'
import { deviceApprovalSchema } from '@/lib/device-approval'
import { z } from 'zod'

/** Presentational dialog shared with Storybook. Approvals always require an explicit button tap. */
export function DeviceApprovalDialog({
  request,
  busy = false,
  error,
  onApprove,
  onIgnore,
}: {
  request: ApprovalRequest
  busy?: boolean
  error?: string | null
  onApprove: () => void
  onIgnore: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const ignore = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const previous = document.activeElement as HTMLElement | null
    element.showModal()
    ignore.current?.focus()
    return () => {
      element.close()
      previous?.focus()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      data-testid="device-request"
      className="post-composer-dialog device-approval-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onIgnore()
      }}
    >
      <div
        className="mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
        aria-hidden="true"
      >
        <svg
          width="26"
          height="26"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
        >
          <path d="M12 3 4 6v6c0 4 4 7 8 9 4-2 8-5 8-9V6z" />
          <path d="M12 7v6m0 3v1" />
        </svg>
      </div>
      <h2 id={titleId} className="text-2xl font-semibold">
        Approve a new sign-in?
      </h2>
      <p id={descriptionId} className="mt-3 text-base text-gray-600 dark:text-gray-300">
        A new device wants access to your Heard account and encrypted history. Only approve if you
        are signing in on the new device now.
      </p>
      <dl className="my-5 rounded-2xl border border-gray-400/30 p-4 text-base">
        <dt className="text-sm text-gray-500">Device</dt>
        <dd className="mt-1 break-words font-medium">{request.displayName}</dd>
        <dt className="mt-3 text-sm text-gray-500">Device ID</dt>
        <dd className="mt-1 break-all font-mono text-sm">{request.deviceId}</dd>
        <dt className="mt-3 text-sm text-gray-500">Requested</dt>
        <dd className="mt-1">
          {new Date(request.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        </dd>
      </dl>
      <p className="text-sm text-gray-600 dark:text-gray-300">
        Not you? Ignore this request and{' '}
        <Link className="underline" href="/security" onClick={onIgnore}>
          review your account security
        </Link>
        . Requests expire after 10 minutes.
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="mt-6 flex flex-wrap gap-3">
        <button
          ref={ignore}
          type="button"
          disabled={busy}
          onClick={onIgnore}
          className="min-h-11 flex-1 rounded-full border px-5 py-3"
        >
          Ignore
        </button>
        <button
          type="button"
          data-testid="approve-device"
          disabled={busy}
          onClick={onApprove}
          className="min-h-11 flex-1 rounded-full bg-gray-900 px-5 py-3 text-white dark:bg-white dark:text-gray-900"
        >
          {busy ? 'Approving…' : 'Approve'}
        </button>
      </div>
    </dialog>
  )
}

export function DeviceApprovalBanner({ heard }: { heard: HeardClient | null }) {
  return heard ? (
    <DeviceApprovalController key={`${heard.userId}:${heard.deviceId}`} heard={heard} />
  ) : null
}

function DeviceApprovalController({ heard }: { heard: HeardClient }) {
  const { requests, dismiss } = useDeviceRequests(heard)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ request: ApprovalRequest; message: string } | null>(null)
  const target =
    typeof window === 'undefined'
      ? null
      : new URLSearchParams(window.location.search).get('approval')
  const request = requests.find((item) => item.id === target) ?? requests[0]
  if (!heard || !request) return null
  return (
    <DeviceApprovalDialog
      key={request.deviceId}
      request={request}
      busy={busy}
      error={
        error?.request.deviceId === request.deviceId && error.request.ts === request.ts
          ? error.message
          : null
      }
      onIgnore={() => {
        if (!busy) void dismiss(request)
      }}
      onApprove={() => {
        if (busy) return
        setBusy(true)
        setError(null)
        void (async () => {
          try {
            if (request.expiresAt <= Date.now()) throw new Error('expired')
            if (request.id) {
              const latest = z
                .object({ requests: z.array(deviceApprovalSchema) })
                .parse(await approvalRequest(heard))
              if (
                !latest.requests.some((r) => r.id === request.id && r.deviceId === request.deviceId)
              )
                throw new Error('expired')
            }
            const { devices } = await heard.matrix.getDevices()
            if (!devices.some((d) => d.device_id === request.deviceId)) throw new Error('expired')
            if (request.expiresAt <= Date.now()) throw new Error('expired')
            await approveDevice(heard.matrix, request.deviceId)
            await dismiss(request)
          } catch (err) {
            setError({
              request,
              message:
                err instanceof Error && err.message === 'expired'
                  ? 'This request is no longer available. Ask the new device to try again.'
                  : 'Could not approve. Check your connection and try again.',
            })
          } finally {
            setBusy(false)
          }
        })()
      }}
    />
  )
}
