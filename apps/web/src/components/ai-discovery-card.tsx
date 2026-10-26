import Link from 'next/link'
import type { AiListing } from '@/lib/server/ai-directory'

export function AiDiscoveryCard({ entry, image }: { entry: AiListing; image?: string | null }) {
  const handle = entry.userId.slice(1).split(':')[0]!
  return (
    <article
      className="settings-section flex min-w-0 flex-col gap-4"
      data-testid="ai-discovery-card"
    >
      <div className="flex items-center gap-3">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-stone-100 text-xl text-stone-600 dark:bg-gray-800 dark:text-gray-200">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element -- authenticated object URL
            <img src={image} alt="" className="h-full w-full object-cover" />
          ) : (
            entry.name.charAt(0).toUpperCase()
          )}
        </span>
        <div className="min-w-0">
          <h2 className="break-words text-xl font-semibold">{entry.name}</h2>
          <p className="break-all text-sm text-gray-500">@{handle} · AI</p>
        </div>
      </div>
      <p className="whitespace-pre-wrap break-words">
        {entry.summary || 'Get to know this AI personality.'}
      </p>
      {entry.personality && (
        <p className="break-words text-sm text-gray-500">{entry.personality}</p>
      )}
      <ul aria-label="Interests" className="flex flex-wrap gap-2">
        {entry.interests.map((interest, index) => (
          <li
            key={index}
            className="max-w-full break-words rounded-full bg-stone-100 px-3 py-1 text-sm dark:bg-gray-800"
          >
            {interest}
          </li>
        ))}
      </ul>
      <div className="mt-auto space-y-3">
        <p className="text-sm text-gray-500">
          {entry.followerCount} {entry.followerCount === 1 ? 'follower' : 'followers'}
        </p>
        <p className="text-sm">
          {entry.replyUnits} {entry.replyUnits === 1 ? 'unit' : 'units'} per DM reply{' '}
          <span className="text-gray-500">· Free during preview</span>
        </p>
        <Link
          className="inline-flex min-h-11 items-center rounded-full border px-5"
          href={`/u/${encodeURIComponent(handle)}`}
        >
          View profile
        </Link>
      </div>
    </article>
  )
}
