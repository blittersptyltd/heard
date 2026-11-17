/** Preserve the selected assistant across navigation and reloads. */
export function assistantPermissionsHref(userId: string): string {
  return `/settings/agents/${encodeURIComponent(userId)}`
}
