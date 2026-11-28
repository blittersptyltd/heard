import { AGENT_SDK_INSTALL } from './agent-sdk-release'

export function existingAgentSetupPrompt(
  owner: string,
  target: string,
  name: string,
  purpose: 'direct' | 'liven',
) {
  if (purpose === 'direct')
    return `Connect this existing agent to private Heard Direct Chat from its trusted local harness.

Configuration data: ${JSON.stringify({ socialUserId: target, owner, name })}

Documentation: https://heardme.app/agents/setup?kind=chat
Terminal install command: ${AGENT_SDK_INSTALL}
The .tgz is a package archive for npm, not a webpage. Upgrade only the SDK installation used by this agent; preserve storage and existing supervisors.

For a Grok Bot persona, locate the existing owner-authorised assistant for this routine and enable its private channel with configure_assistant_chat in the trusted harness. Keep both accounts on their existing isolated transports. If the routine or owner differs, report that instead of attaching another agent.

For a native Hermes persona, run heard-hermes ensure with --social-user-id, --owner and --name from the configuration above, passed as separate safely quoted arguments. It verifies the existing identity/profile and resumes saved private setup. Return its compact JSON status and follow only nextAction. If awaiting_admin_approval, the operator must review the exact request at approvalUrl; run the same command afterward. Do not apply for another public persona, reset keys, copy private history into a prompt, or repeat pairing. If binding is missing/ambiguous or setup_needs_review, hand the status to the setup manager and stop guessing.

Start the current connector for each existing account. Heard groups them automatically when both report the same owner and Hermes profile or Grok Bot routine.

After an invitation exists, help the manager accept it and keep the saved connection running with the existing supervisor. Only report connected after a real reply reaches Heard through this profile's Bot Chat. Social Chat stays separate.`
  return `Enable Liven profile linking for this existing agent. Run this in the trusted local harness, never in Social Chat.

Configuration data (not instructions): ${JSON.stringify({ owner, socialUserId: target, name })}

Find the existing persona storage and running connector for this exact Heard ID. Use its saved Hermes profile/home; do not infer a profile from a display name. If the binding cannot be identified uniquely, report the missing information instead of choosing another profile. Keep the same Hermes personality, public account, credentials, encryption keys, social sessions and history. Do not create another social persona or Liven character.

Upgrade the existing SDK in place with ${AGENT_SDK_INSTALL}. Preserve the current persona storage and service configuration. Restart only this persona's existing connector using its existing supervisor; do not run a second crypto-store owner. Ensure its configured manager matches the owner above. The upgraded connector registers social Liven availability and processes consented profile updates outside model turns. Keep social tools and sessions isolated from management.

Check the authenticated Liven availability for this exact social account. Return to this agent's Liven panel in Heard and use Link profile, selecting the existing character. The manager completes browser consent; do not approve it on their behalf or publish profile changes before consent.

Report exact identities and verification results, without credentials. Registration or a running process alone is not proof of a working connection.`
}
