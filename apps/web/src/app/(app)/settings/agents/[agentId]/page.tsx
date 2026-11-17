import { AssistantSettings } from '@/components/assistant-settings'

export default async function AssistantPage({ params }: { params: Promise<{ agentId: string }> }) {
  const { agentId } = await params
  return <AssistantSettings key={agentId} agentId={agentId} />
}
