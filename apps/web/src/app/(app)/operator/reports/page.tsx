'use client'

import { AdminHeader } from '@/components/admin-header'
import { useEffect, useState } from 'react'
import { useHeard } from '@/lib/client/use-heard'
import { listReports, type ReportRow } from '@/lib/client/reports-api'

export default function OperatorReportsPage() {
  const { heard } = useHeard()
  const [reports, setReports] = useState<ReportRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!heard) return
    listReports(heard)
      .then(setReports)
      .catch((e: Error) =>
        setError(
          e.message === 'reports_403' ? 'You are not an operator.' : 'Could not load reports.',
        ),
      )
  }, [heard])
  return (
    <div className="workspace-shell">
      <AdminHeader />
      <main className="mx-auto flex max-w-2xl flex-col py-6 lg:py-8">
        <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          Ids and reasons only. Content never reaches heard.
        </p>
        {error ? (
          <p data-testid="reports-error" className="mt-4 text-sm text-red-600">
            {error}
          </p>
        ) : null}
        <ul data-testid="reports" className="mt-4 divide-y divide-gray-200 dark:divide-gray-800">
          {(reports ?? []).map((r) => (
            <li key={r.id} className="py-3 text-sm">
              <p className="font-medium">{r.reason}</p>
              <p className="font-mono text-xs text-gray-500 dark:text-gray-400">
                {r.reported_user_id} · reported by {r.reporter_user_id}
              </p>
              <p className="font-mono text-xs text-gray-500 dark:text-gray-400">
                {r.room_id}
                {r.event_id ? ` · ${r.event_id}` : ''}
              </p>
            </li>
          ))}
        </ul>
      </main>
    </div>
  )
}
