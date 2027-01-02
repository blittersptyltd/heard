// Translate legacy terms only in fixed core diagnostics, never in user content.
export function groupDiagnostic(text: string) {
  return text.replace(/\bherds\b/g, 'groups').replace(/\bherd\b/g, 'group')
}
