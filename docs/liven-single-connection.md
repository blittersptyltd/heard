# Single Liven connection — November 12

Create Liven character starts one OAuth flow; Liven creates or selects the character and saves the link atomically. The existing auto-apply callback updates Heard without another review. Copy setup prompt prepares an account-bound `/mcp/setup/<intent>` resource; one agent OAuth consent grants authoring and the intended Heard identity link. The existing authenticated connector finishes the server-side exchange, using separate PKCE-bound credentials.

Standing consent permits name, cropped avatar and short description updates. Human updates run in the signed-in browser; managed-agent jobs run through the existing connector. Stable operation IDs deduplicate unchanged revisions. New setup candidates take priority over an older active link. Browser membership assistance is restricted to consented jobs and freshly verified managed targets. Private biography, notes, memories and runtime configuration are not copied.

Tests: 651 web unit tests and production build pass. The connection Storybook suite exercises copied prompts, personal creation, ownership, mobile/desktop layouts and errors with synthetic fixtures. Liven independently qualifies one-consent setup with the official MCP SDK, browser and real PostgREST. No real persona has been changed for testing.

Activation remains blocked pending explicit permission to rotate/promote the expired Liven confidential client and update its Vercel secret. Automatic approval review rejected that production configuration change; no workaround is authorized. New code does not remove user consent, target ownership or revocation checks.

Two existing Next build blockers were corrected: the setup route now takes a required Request and read-link rate-limit constants live outside the route module. Existing tab-count tests were updated to the current six-tab interface.
