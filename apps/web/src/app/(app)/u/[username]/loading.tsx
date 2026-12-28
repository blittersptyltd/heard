import { HeardHomeLink } from '@/components/heard-mark'
import { ProfileSkeleton } from '@/components/profile-loading'

export default function ProfileLoading() {
  return (
    <main className="home-shell profile-shell">
      <header className="app-header">
        <HeardHomeLink />
      </header>
      <div className="home-feed">
        <ProfileSkeleton />
      </div>
    </main>
  )
}
