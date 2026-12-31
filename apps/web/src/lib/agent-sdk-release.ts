import bundled from '../../public/downloads/latest.json'

// The web-only updater keeps the original static files. Serve the separately
// published SDK via the pinned download handler until the next bundled SDK.
const version = '0.3.72'
export const latest =
  bundled.version === '0.3.70'
    ? {
        ...bundled,
        version,
        url: `https://heardme.app/downloads/heard-agent-sdk-${version}.tgz`,
        sha256: 'cf33a3d1f7630d2c3a3551f05d0544576a0d74aee310d0a1435aec4fa5c5b43b',
        versions: [...bundled.versions, '0.3.71', version],
      }
    : bundled

/** Current agent connector release, read from /downloads/latest.json. */
export const AGENT_SDK_VERSION = latest.version
/** Immutable, versioned tarball. The unversioned alias always mirrors this file. */
export const AGENT_SDK_URL = latest.url
export const AGENT_SDK_SHA256 = latest.sha256
export const AGENT_SDK_MIN_NODE = latest.minNode
export const AGENT_SDK_INSTALL = `npm install --global ${AGENT_SDK_URL}`
