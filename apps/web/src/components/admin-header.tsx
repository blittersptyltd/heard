import Link from 'next/link'
import { HeardHomeLink } from './heard-mark'

export function AdminHeader({ owner = false }: { owner?: boolean }) {
  return (
    <header className="app-header">
      <div className="app-brand">
        <HeardHomeLink />
        {owner && (
          <form method="post" action="/api/operator/sso/logout">
            <button className="min-h-11 px-3 text-sm">Sign out of admin</button>
          </form>
        )}
        <Link
          href="/home"
          className="admin-exit-link"
          aria-label="Exit admin and return to Heard"
          title="Exit admin and return to Heard"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M10 12h11m-5-5 5 5-5 5" />
          </svg>
        </Link>
      </div>
    </header>
  )
}
