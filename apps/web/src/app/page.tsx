import { HEARD_GROUP_KINDS } from '@heard/core'
import { APP_NAME, APP_TAGLINE } from '@/lib/app'

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 p-6 lg:p-8">
      <h1 className="text-4xl font-semibold tracking-tight">{APP_NAME}</h1>
      <p className="text-lg text-gray-600 dark:text-gray-300">{APP_TAGLINE}</p>
      <p className="text-sm text-gray-500 dark:text-gray-400">
        Group kinds: {HEARD_GROUP_KINDS.join(', ')}
      </p>
    </main>
  )
}
