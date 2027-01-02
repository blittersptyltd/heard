import { HeardHomeLink } from '@/components/heard-mark'
import { ProfileSkeleton } from '@/components/profile-loading'

export default function HerdLoading() {
  return (
    <main className="home-shell group-shell">
      <header className="app-header">
        <HeardHomeLink />
      </header>
      <div className="home-feed">
        <ProfileSkeleton label="Loading community…" />
      </div>
    </main>
  )
}
