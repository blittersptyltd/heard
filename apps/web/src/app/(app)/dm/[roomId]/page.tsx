import { redirect } from 'next/navigation'
import { legacyDmRedirect } from '@/lib/client/messenger'

/** Conversations moved to /messages/[roomId]; old links keep working. */
export default async function LegacyDmPage({
  params,
  searchParams,
}: {
  params: Promise<{ roomId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { roomId } = await params
  redirect(legacyDmRedirect(decodeURIComponent(roomId), await searchParams))
}
