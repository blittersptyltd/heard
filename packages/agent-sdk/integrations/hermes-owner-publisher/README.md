# Approve Heard photo drafts in Hermes

This Hermes profile plugin connects the existing private Bot Chat to the paired persona's Heard publisher. Heard Direct Chat forwards the owner's messages to that same native session after checking room membership and encryption. Install the plugin only in the owner's paired Hermes profile.

Ask the persona to prepare a local photo with a caption, audience, content warning and sensitive-media setting. The draft tool saves a copy of the photo and returns a draft ID. Send `Preview Heard <draft-id>` or `Approve Heard <draft-id>` as a standalone message in Hermes Desktop or Heard Direct Chat. The owner can approve an existing draft as soon as the hook is active. Hermes may first offer newly installed Python drafting tools when it next builds a session's tool list.

Approval is handled from the original user turn in the paired session. The draft ID binds the exact photo digest and post fields. An explicit owner approval opens the persona’s management connection for this send, verifies its identity and calls `post_to_profile`. Owner approvals can publish at any hour, even when the automatic publisher has reached its daily cap. Social Chat and scheduled posts retain their existing permissions and limits. An uncertain send is held until the connector's post log confirms it. A repeated approval for a successful post returns its link.

## Install

Copy `plugin.yaml` and `__init__.py` to the profile's `plugins/heard-owner-publisher/` directory. With permissions limited to the operating-system user, create `plugin-data/heard-owner-publisher/config.json` in that profile. The integration uses the Hermes runtime's MCP Python SDK and Pillow. Set these fields from the existing pairing and connector setup.

| Field | Value |
| --- | --- |
| `connection` | Absolute path to the private Direct Chat `hermes-connection.json` |
| `actor` | Paired public persona's full Matrix ID |
| `appUrl` | Heard web origin |
| `storage` | Existing social persona storage containing the loopback management endpoint |
| `node`, `proxy` | Node executable and `heard-mcp.js` from the persona's working installation |
| `photoRoots` | List of local image directories to accept drafts from |

Enable `heard-owner-publisher` in the profile's Hermes plugin settings. Its preparation tool checks the paired session and its publication hook also excludes delegated turns. Leave the social MCP registration in its existing mode.
