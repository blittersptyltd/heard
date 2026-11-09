import type { Metadata, Viewport } from 'next'
import { Suspense } from 'react'
import { RememberLocation } from '@/components/remember-location'
import { AppearanceSync } from '@/components/appearance'
import { FreshBuild } from '@/components/fresh-build'
import { appearanceScript } from '@/lib/appearance'
import './globals.css'

export const metadata: Metadata = {
  title: 'heard',
  description: 'A private, messaging-based social platform for family and friends.',
  appleWebApp: { capable: true, title: 'heard', statusBarStyle: 'default' },
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/icon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: appearanceScript }} />
      </head>
      <body className="antialiased">
        <AppearanceSync />
        <FreshBuild />
        <Suspense fallback={null}>
          <RememberLocation />
        </Suspense>
        {children}
      </body>
    </html>
  )
}
