/**
 * Agent accounts are @agent.<owner>.<slug> (managed assistants) or @ai.<name> (personas). Human
 * usernames cannot contain a dot. Mirrors isAgentUserId in @heard/core and @heard/agent-sdk, which
 * server routes cannot import without a second matrix-js-sdk entrypoint.
 */
export function isAgentUserId(userId: string): boolean {
  return /^@(ai\.|agent\.)/.test(userId)
}
