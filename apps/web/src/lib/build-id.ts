/**
 * Build identity. The client bundle carries the deployment it was built in (inlined by
 * next.config as HEARD_BUILD_ID); the server reads the deployment that is running now. When an
 * open app (an iPhone home screen app can stay open for days, and Safari restores old pages from
 * its back/forward cache) finds they differ, it reloads instead of showing an old interface.
 */
export function bundledBuild(): string {
  return process.env.HEARD_BUILD_ID ?? ''
}

/** Read at request time (bracket access, so it is never inlined at build time). */
export function runningBuild(env: Record<string, string | undefined> = process.env): string {
  return env['VERCEL_DEPLOYMENT_ID'] || env['VERCEL_GIT_COMMIT_SHA'] || ''
}

/** Reload only when both builds are known and differ (local dev knows neither). */
export function isStale(bundled: string, running: string | undefined): boolean {
  return Boolean(bundled && running && bundled !== running)
}

/** At most one version reload a minute: a deploy that is still settling can't loop the app. */
export function reloadAllowed(lastReloadAt: number, now: number): boolean {
  return !(now - lastReloadAt < 60_000 && now >= lastReloadAt)
}
