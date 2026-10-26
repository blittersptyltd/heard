import Link from 'next/link'

export interface ConversationItem {
  id: string
  name: string
  preview: string
  href: string
}

/** Same conversation rows in the inbox and its responsive stories. */
export function ConversationList({ items }: { items: ConversationItem[] }) {
  return items.length ? (
    <ul data-testid="dms" className="divide-y divide-gray-200 dark:divide-gray-800">
      {items.map((item) => (
        <li key={item.id}>
          <Link
            href={item.href}
            className="flex min-h-20 items-center gap-4 rounded-xl px-3 py-4 hover:bg-gray-500/10 focus-visible:outline-2"
          >
            <span
              aria-hidden="true"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-stone-200 text-stone-700 dark:bg-gray-800 dark:text-gray-200"
            >
              {item.name.replace(/^@/, '').charAt(0).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{item.name}</span>
              <span className="mt-1 block truncate text-sm text-gray-500 dark:text-gray-400">
                {item.preview}
              </span>
            </span>
            <span aria-hidden="true">→</span>
          </Link>
        </li>
      ))}
    </ul>
  ) : (
    <p className="text-sm text-gray-500">
      No conversations yet. Choose someone from People to say hello.
    </p>
  )
}
