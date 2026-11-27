import { AgentSettings } from '@/components/persona-agent-settings'

export default async function AgentPage({ params }: { params: Promise<{ agentId: string }> }) {
  const { agentId: encodedAgentId } = await params
  const agentId = decodeURIComponent(encodedAgentId)
  return <AgentSettings key={agentId} agentId={agentId} />
}
