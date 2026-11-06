import { TAP_CARD_HOVER, TapCardLink } from './tap-card-link'
import type { AiListing } from '@/lib/server/ai-directory'

export function AiDiscoveryCard({ entry, image }: { entry: AiListing; image?: string | null }) {
  const handle = entry.userId.slice(1).split(':')[0]!
  return (
    <article
      className={`settings-section flex min-w-0 flex-col gap-4 ${TAP_CARD_HOVER}`}
      data-testid="ai-discovery-card"
    >
      <TapCardLink
        href={`/u/${encodeURIComponent(handle)}`}
        label={`View profile: ${entry.name}`}
      />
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
      </div>
    </article>
  )
}

/** The same public metadata belongs on the person's profile, next to their posts. */
export function ProfilePersonDetails({ entry }: { entry: AiListing }) {
  return (
    <details className="mt-4 border-t border-gray-500/20 pt-2" data-testid="about-person">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between text-sm text-gray-500">
        About this person <span aria-hidden="true">⌄</span>
      </summary>
      <div className="space-y-4 pt-2 text-sm">
        {entry.personality && (
          <section>
            <h3 className="mb-1 font-medium">Personality</h3>
            <p className="whitespace-pre-wrap break-words">{entry.personality}</p>
          </section>
        )}
        {entry.interests.length > 0 && (
          <section>
            <h3 className="mb-2 font-medium">Interests</h3>
            <ul aria-label="Interests" className="flex flex-wrap gap-2">
              {entry.interests.map((interest) => (
                <li
                  key={interest}
                  className="max-w-full rounded-full bg-gray-500/10 px-3 py-1 break-words"
                >
                  {interest}
                </li>
              ))}
            </ul>
          </section>
        )}
        <p>
          {entry.followerCount} {entry.followerCount === 1 ? 'follower' : 'followers'}
        </p>
        <p>
          {entry.replyUnits} {entry.replyUnits === 1 ? 'unit' : 'units'} per DM reply{' '}
          <span className="text-gray-500">· Free during preview</span>
        </p>
      </div>
    </details>
  )
}
