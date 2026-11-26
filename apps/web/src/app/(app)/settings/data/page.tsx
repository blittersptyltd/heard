'use client'

import { SettingsShell } from '@/components/settings-shell'
import { SettingsSection } from '@/components/workspace-layout'
import { useState, type FormEvent } from 'react'
import { collectExport, deleteAccount } from '@heard/core'
import { useHeard } from '@/lib/client/use-heard'
import { buildArchive, downloadBlob } from '@/lib/client/export-archive'
import { forgetDeviceInstallation } from '@/lib/client/device-installation'
import { clearSession } from '@/lib/client/session'
import { Field, FormError, PrimaryButton, SecondaryButton } from '@/components/auth-form'

export default function DataPage() {
  const { heard } = useHeard()
  const [progress, setProgress] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function exportAll(): Promise<void> {
    if (!heard) return
    setError(null)
    setDone(null)
    setBusy(true)
    try {
      const result = await collectExport(heard.matrix, (p) =>
        setProgress(`Reading ${p.room} (${p.index + 1} of ${p.total})…`),
      )
      setProgress('Packing…')
      const blob = buildArchive(result)
      downloadBlob(blob, `heard-export-${new Date().toISOString().slice(0, 10)}.zip`)
      setDone(`Saved ${result.rooms.length} rooms and ${result.files.length} files.`)
    } catch {
      setError('Export failed. Try again.')
    } finally {
      setProgress(null)
      setBusy(false)
    }
  }

  async function remove(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!heard || !password || !confirm) return
    if (!window.confirm('Delete your account now? This cannot be undone.')) return
    setError(null)
    setBusy(true)
    try {
      const res = await fetch('/api/account', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}` },
      })
      if (!res.ok) throw new Error('service')
      await deleteAccount(heard.matrix, password)
      await forgetDeviceInstallation(heard.userId).catch(() => undefined)
      clearSession()
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/')
    } catch {
      setError('Could not delete the account. Check your password and try again.')
      setBusy(false)
    }
  }

  return (
    <SettingsShell
      heard={heard}
      active="/settings/data"
      title="Your data"
      intro="Everything you can read, you can take with you. Everything about you, you can remove."
    >
      <FormError message={error} />
      <div className="settings-card-grid items-start">
        <SettingsSection
          title="Export your data"
          layout="split"
          description="Keep a copy of your conversations, posts and media."
        >
          <p className="text-sm text-gray-600 dark:text-gray-300">
            A zip with every group, conversation and profile you are in: messages, posts, comments
            and photos, decrypted on this device. It never touches a server in this form.
          </p>
          <PrimaryButton type="button" disabled={busy || !heard} onClick={exportAll}>
            {progress ?? (busy ? 'Working…' : 'Export everything')}
          </PrimaryButton>
          {done ? (
            <p
              role="status"
              data-testid="export-done"
              className="text-sm text-gray-600 dark:text-gray-300"
            >
              {done}
            </p>
          ) : null}
        </SettingsSection>

        <SettingsSection
          title="Delete account"
          layout="split"
          tone="danger"
          description="Permanently close your Heard account."
        >
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Your account is deactivated, you leave every room, your agents are revoked and heard
            forgets you. Messages you sent stay with the people who received them, as they do on any
            messenger. Export first if you want a copy.
          </p>
          <form onSubmit={remove} className="space-y-4" noValidate>
            <Field
              label="Password"
              id="password"
              type="password"
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
            />
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                data-testid="confirm-delete"
                checked={confirm}
                onChange={(e) => setConfirm(e.target.checked)}
                className="mt-0.5 h-5 w-5"
              />
              <span>I understand this cannot be undone.</span>
            </label>
            <SecondaryButton type="submit" disabled={busy || !heard || !password || !confirm}>
              {busy ? 'Deleting…' : 'Delete my account'}
            </SecondaryButton>
          </form>
        </SettingsSection>
      </div>
    </SettingsShell>
  )
}
