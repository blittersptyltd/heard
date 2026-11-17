import { AssistantSettings } from '@/components/assistant-settings'

export default async function AssistantPage({ params }: { params: Promise<{ agentId: string }> }) {
  const { agentId: encodedAgentId } = await params
  // Route params retain URL escaping; the account API returns the literal Matrix user ID.
  const agentId = decodeURIComponent(encodedAgentId)
  return <AssistantSettings key={agentId} agentId={agentId} />
}
