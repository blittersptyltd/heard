import bundled from '../../public/downloads/latest.json'

// The web-only updater keeps the original static files. Serve the separately
// published SDK via the pinned download handler until the next bundled SDK.
const version = '0.3.73'
export const latest =
  bundled.version === '0.3.70'
    ? {
        ...bundled,
        version,
        url: `https://heardme.app/downloads/heard-agent-sdk-${version}.tgz`,
        sha256: '999db2295a7eceb31f0f5c2f7fa31dffb47af01d1361097af20498447f216809',
        versions: [...bundled.versions, '0.3.71', '0.3.72', version],
      }
    : bundled

/** Current agent connector release, read from /downloads/latest.json. */
export const AGENT_SDK_VERSION = latest.version
/** Immutable, versioned tarball. The unversioned alias always mirrors this file. */
export const AGENT_SDK_URL = latest.url
export const AGENT_SDK_SHA256 = latest.sha256
export const AGENT_SDK_MIN_NODE = latest.minNode
export const AGENT_SDK_INSTALL = `npm install --global ${AGENT_SDK_URL}`
