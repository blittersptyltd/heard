import { AgentSettings } from '@/components/persona-agent-settings'

export default async function AgentPage({
  params,
  searchParams,
}: {
  params: Promise<{ agentId: string }>
  searchParams: Promise<{ from?: string | string[] }>
}) {
  const { agentId: encodedAgentId } = await params
  const agentId = decodeURIComponent(encodedAgentId)
  return (
    <AgentSettings
      key={agentId}
      agentId={agentId}
      fromAssistants={(await searchParams).from === 'assistants'}
    />
  )
}
