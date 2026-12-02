import { openIdConfiguration } from '@/lib/server/openid-config'
import LoginForm from './login-form'

export const dynamic = 'force-dynamic'

export default function LoginPage() {
  return <LoginForm openId={Boolean(openIdConfiguration())} />
}
