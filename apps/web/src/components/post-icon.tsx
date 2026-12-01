const outlines = {
  reply:
    'M20.8 11.6a8.7 8.7 0 0 1-8.9 8.6c-1.5 0-2.9-.3-4.2-.9L3 20.7l1.3-4.6A8.5 8.5 0 0 1 3.2 12a8.8 8.8 0 0 1 17.6-.4Z',
  repost:
    'M3.2 9a8.7 8.7 0 0 1 15-3l2.2 2.5M20.4 3.6v5h-5M20.8 15a8.7 8.7 0 0 1-15 3l-2.2-2.5M3.6 20.4v-5h5',
  like: 'M20.4 4.9a5.3 5.3 0 0 0-7.5 0l-.9 1-.9-1a5.3 5.3 0 0 0-7.5 7.5l8.4 8.4 8.4-8.4a5.3 5.3 0 0 0 0-7.5Z',
  save: 'M6 3.5h12v17L12 17l-6 3.5Z',
}

export function PostIcon({
  name,
  filled = false,
}: {
  name: keyof typeof outlines | 'share'
  filled?: boolean
}) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="shrink-0"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {name === 'share' ? (
        <>
          <circle cx="5" cy="12" r="3" />
          <circle cx="18" cy="5" r="3" />
          <circle cx="18" cy="19" r="3" />
          <path d="m7.7 10.6 7.6-4.2m-7.6 7 7.6 4.2" />
        </>
      ) : (
        <path d={outlines[name]} />
      )}
    </svg>
  )
}
