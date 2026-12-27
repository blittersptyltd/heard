import { notFound } from 'next/navigation'
import { localOwnerSettings } from '@/lib/server/operator-sso'
import { ownerSite } from '@/lib/server/owner-site'
import { OwnerSetup } from '@/components/local-owner'

export const dynamic = 'force-dynamic'
export default async function SetupPage() {
  const cfg = localOwnerSettings()
  if (!cfg || (await ownerSite())) notFound()
  return (
    <OwnerSetup domain={new URL(cfg.origin).host} local={process.env.HEARD_LOCAL_ONLY === '1'} />
  )
}
