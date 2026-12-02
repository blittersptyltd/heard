'use client'
import { OperatorConsole } from '@/components/operator-console'
import { useHeard } from '@/lib/client/use-heard'
export default function OperatorPage() {
  const { heard, error } = useHeard()
  return <OperatorConsole heard={heard} connectionError={error} />
}
