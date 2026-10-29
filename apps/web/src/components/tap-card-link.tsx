import Link from 'next/link'

/**
 * The stretched link that makes a whole `.tap-card` the tap target. It is empty, so it never
 * nests other controls, and its label names the card ("View profile: Ben", "Open group: Rides").
 */
export function TapCardLink({ href, label }: { href: string; label: string }) {
  return <Link href={href} aria-label={label} className="tap-card-link" data-testid="card-link" />
}

/** Hover feedback shared by tappable cards. */
export const TAP_CARD_HOVER =
  'tap-card transition-colors hover:border-gray-400 dark:hover:border-gray-600'
