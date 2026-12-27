import type { ReactNode } from 'react'
import { notFound } from 'next/navigation'
import { serverEnv } from '@/lib/server/env'

export const dynamic = 'force-dynamic'

export default function OperatorLayout({ children }: { children: ReactNode }) {
  if (serverEnv().OPERATOR_ACCESS_MODE !== 'matrix-allowlist') notFound()
  return children
}
