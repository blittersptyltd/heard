import Image from 'next/image'

/** Official heard mark. The UI uses the SVG; favicon and the manifest use the PNGs. */
export function HeardMark({ size = 48, className }: { size?: number; className?: string }) {
  return (
    <Image
      src="/heard-mark.svg"
      alt="heard"
      width={size}
      height={size}
      priority
      unoptimized
      className={className ? `shrink-0 ${className}` : 'shrink-0'}
    />
  )
}
