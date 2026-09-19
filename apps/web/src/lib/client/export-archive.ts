import { zipSync, strToU8 } from 'fflate'
import type { ExportResult } from '@heard/core'

/** Packs an export into a zip: one JSON per room, a manifest, and media files. */
export function buildArchive(result: ExportResult): Blob {
  const entries: Record<string, Uint8Array> = {}
  entries['README.txt'] = strToU8(
    [
      'heard export',
      `Exported ${result.exportedAt} for ${result.userId}.`,
      'rooms/<room>.json holds messages, posts and comments, decrypted on your device.',
      'media/ holds photos, decrypted. Nothing here ever existed in this form on a server.',
    ].join('\n'),
  )
  entries['manifest.json'] = strToU8(
    JSON.stringify(
      {
        exportedAt: result.exportedAt,
        userId: result.userId,
        rooms: result.rooms.map((r) => ({ roomId: r.roomId, name: r.name, kind: r.kind })),
      },
      null,
      2,
    ),
  )
  for (const room of result.rooms) {
    const safe = room.roomId.replace(/[^a-zA-Z0-9._-]/g, '_')
    entries[`rooms/${safe}.json`] = strToU8(JSON.stringify(room, null, 2))
  }
  for (const file of result.files) entries[file.path] = file.bytes
  return new Blob([zipSync(entries, { level: 6 })], { type: 'application/zip' })
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
