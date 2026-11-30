import { loadVisitorProfile, VisitorProfile } from '@/components/visitor-profile'
export const dynamic = 'force-dynamic'
export default async function PublicProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>
  searchParams: Promise<{ post?: string | string[] }>
}) {
  const { username } = await params
  const profile = await loadVisitorProfile(username, (await searchParams).post)
  return <VisitorProfile username={username} profile={profile} />
}
