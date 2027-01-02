// Only translate fixed diagnostics from pre-Communities core builds, never user text.
export function communityDiagnostic(text: string) {
  return text.replace(/\bherds\b/g, 'communities').replace(/\bherd\b/g, 'community')
}
