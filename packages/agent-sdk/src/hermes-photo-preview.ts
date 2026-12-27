import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { HermesTranscript } from './hermes-transcript.js'

export type PhotoPreview = (
  session: string,
  owner: HermesTranscript['rows'][number],
) => Promise<{ reference: string; timestamp: number; png: () => Promise<Buffer> } | undefined>

async function readLocal(path: string, limit: number) {
  if ((await realpath(path)) !== path) throw new Error('Unexpected photo location')
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || !stat.size || stat.size > limit || stat.nlink !== 1)
      throw new Error('Invalid photo file')
    return await file.readFile()
  } finally {
    await file.close()
  }
}

// Hermes appends this outside the terminal result JSON near its run deadline.
// Strip exactly one known suffix. Unknown trailing data must still fail validation.
const wrapUpNotice =
  '\n\n[SYSTEM NOTICE — run time budget nearly exhausted] Run time budget nearly exhausted. ' +
  'Stop new discovery/verification work now. Produce the required final deliverable ' +
  '(answer/JSON/summary) from the state you already have, completing only mandatory writes.'

// A tool result is never a display directive. Only extract the job identifier
// for an explicit, verified local photo receipt from the current Heard turn.
export function localPhotoPreview(home: string, directory: string): PhotoPreview {
  if (!isAbsolute(directory)) throw new Error('Use an absolute photo output directory')
  directory = resolve(directory)
  console.info('Hermes local photo preview enabled for Direct Chat.')
  return async (session, owner) => {
    if (!owner.submissionId?.startsWith('heard-') || !/^\d+$/.test(owner.id)) return
    const db = new DatabaseSync(join(home, 'state.db'), { readOnly: true })
    let row
    try {
      row = db
        .prepare(
          `
        WITH latest AS (
          SELECT role, tool_name, timestamp, content FROM messages
          -- A tool check may arrive before the first poll. Never cross a
          -- completed assistant response, another terminal run or this owner.
          WHERE session_id = ? AND active = 1 AND id > ?
            AND NOT (role = 'tool' AND tool_name IS NOT NULL AND tool_name <> 'terminal')
            AND NOT (role = 'assistant' AND coalesce(content, '') = '')
          ORDER BY id DESC LIMIT 1
        ), cleaned AS (
          SELECT timestamp, CASE WHEN substr(content, -length(notice)) = notice
            THEN substr(content, 1, length(content) - length(notice)) ELSE content END AS result
          FROM latest CROSS JOIN (SELECT ? AS notice) WHERE role = 'tool' AND tool_name = 'terminal'
        ), terminal AS (
          SELECT timestamp, char(10) || rtrim(json_extract(result,'$.output'), char(13) || char(10)) AS output
          FROM cleaned WHERE json_valid(result) AND json_extract(result,'$.exit_code') = 0
            AND json_extract(result,'$.error') IS NULL
        )
        SELECT timestamp, substr(output, instr(output, char(10) || 'MEDIA:') + 7) AS filename
        FROM terminal WHERE instr(output, char(10) || 'MEDIA:' || ?) > 0
          AND ? = (SELECT id FROM messages WHERE session_id = ? AND active = 1 AND role = 'user' ORDER BY id DESC LIMIT 1)
          AND EXISTS (SELECT 1 FROM messages WHERE id = ? AND session_id = ?
            AND json_extract(display_metadata,'$.submission_id') = ?)
      `,
        )
        .get(
          session,
          Number(owner.id),
          wrapUpNotice,
          directory + '/',
          Number(owner.id),
          session,
          Number(owner.id),
          session,
          owner.submissionId,
        )
    } finally {
      db.close()
    }
    if (!row || typeof row.timestamp !== 'number' || typeof row.filename !== 'string') return
    if (!row.filename.startsWith(directory + '/')) return
    const filename = row.filename.slice(directory.length + 1)
    const id = /^([0-9a-f]{32})_\d{5}_\.png$/.exec(filename)?.[1]
    if (!id) return
    const path = join(directory, filename)
    const record = join(directory, '.runs', id + '.json')
    const receipt = JSON.parse((await readLocal(record, 128 * 1024)).toString())
    const started = Date.parse(receipt.started_at)
    if (
      !Number.isFinite(started) ||
      started < owner.timestamp * 1000 ||
      started > row.timestamp * 1000 ||
      receipt.phase !== 'terminal' ||
      receipt.result?.generation_success !== true ||
      receipt.result.path !== path ||
      receipt.result.record_path !== record ||
      !/^[a-f0-9]{64}$/.test(receipt.heard_preview_sha256)
    )
      return
    return {
      reference: 'MEDIA:' + path,
      timestamp: row.timestamp * 1000,
      async png() {
        const bytes = await readLocal(path, 5 * 1024 * 1024)
        if (
          bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
          createHash('sha256').update(bytes).digest('hex') !== receipt.heard_preview_sha256
        )
          throw new Error('Photo verification failed')
        return bytes
      },
    }
  }
}
