import Link from 'next/link'
import Image from 'next/image'

/** Official heard mark. The UI uses the SVG; favicon and the manifest use the PNGs. */
export function HeardMark({
  size = 48,
  className,
  brand = 'heard',
}: {
  size?: number
  className?: string
  brand?: 'heard' | 'heard admin'
}) {
  return (
    <Image
      src={brand === 'heard admin' ? '/heard-admin-mark.svg' : '/heard-mark.svg'}
      alt={brand}
      width={size}
      height={size}
      priority
      unoptimized
      className={className ? `shrink-0 ${className}` : 'shrink-0'}
    />
  )
}

export function HeardHomeLink({ replace = false }: { replace?: boolean }) {
  return (
    <Link
      replace={replace}
      href="/home"
      aria-label="heard"
      className="flex min-h-11 shrink-0 items-center gap-2 text-xl font-semibold tracking-tight"
    >
      <HeardMark size={24} />
      <span>heard</span>
    </Link>
  )
}
