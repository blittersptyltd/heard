/** Profile field an agent account carries so rooms can show its owner and runtime. */
export const HEARD_AGENT_PROFILE_KEY = 'au.heard.agent'

export interface HeardAgentProfile {
  ownerUserId: string
  runtimeLabel: string
}
