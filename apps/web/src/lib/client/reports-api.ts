import type { HeardClient, ReportInput } from '@heard/core'

export async function sendReport(heard: HeardClient, input: ReportInput): Promise<void> {
  const res = await fetch('/api/reports', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}`,
    },
    body: JSON.stringify(input),
  })
  if (!res.ok) throw new Error(`report_${res.status}`)
}

export interface ReportRow {
  id: number
  reporter_user_id: string
  reported_user_id: string
  room_id: string
  event_id: string | null
  reason: string
  created_at: string
  resolved_at: string | null
}

export async function listReports(heard: HeardClient): Promise<ReportRow[]> {
  const res = await fetch('/api/reports', {
    headers: { Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}` },
  })
  if (!res.ok) throw new Error(`reports_${res.status}`)
  return ((await res.json()) as { reports: ReportRow[] }).reports
}

/** Asks for a reason and files the report. Returns false if the person cancelled. */
export async function reportWithPrompt(
  heard: HeardClient,
  input: Omit<ReportInput, 'reason'>,
): Promise<boolean> {
  const reason = window.prompt(
    'What is wrong? Only the ids and your words go to heard; the message itself stays encrypted.',
  )
  if (!reason?.trim()) return false
  await sendReport(heard, { ...input, reason: reason.trim() })
  return true
}
