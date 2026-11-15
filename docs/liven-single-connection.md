# Single Liven connection

## November 15 regression recovery

The November 12 integration branch was deployed but had not reached `main`.
A later main deployment restored the older strict token schema, which rejected
Liven's valid `link.ongoingUpdates` response after exchanging the single-use code.
The result was a generic callback failure even though linking was enabled and
the confidential client remained valid through February 10, 2027.

The integration is now reconciled with current main, preserving newer chat work.
A transport regression covers code exchange and refresh with ongoing consent.
Do not diagnose the global flag from an unauthenticated `/api/liven/profile-link`
response: that endpoint deliberately returns `enabled:false` without verified
account access. Do not replay callback URLs. After deploying the repair, start a
fresh connection from Heard and select the existing Liven character.

Validation: all 655 web tests and the production webpack/typechecked build pass.
All 22 focused Storybook/browser checks pass, including keyboard controls and
320–1440px loading/connected states. Deployment verification follows after rollout.

## November 12 rollout

Create Liven character starts one OAuth flow; Liven creates or selects the character and saves the link atomically. The existing auto-apply callback updates Heard without another review. Copy setup prompt prepares an account-bound `/mcp/setup/<intent>` resource; one agent OAuth consent grants authoring and the intended Heard identity link. The existing authenticated connector finishes the server-side exchange, using separate PKCE-bound credentials.

Standing consent permits name, cropped avatar and short description updates. Human updates run in the signed-in browser; managed-agent jobs run through the existing connector. Stable operation IDs deduplicate unchanged revisions. New setup candidates take priority over an older active link. Browser membership assistance is restricted to consented jobs and freshly verified managed targets. Private biography, notes, memories and runtime configuration are not copied.

Tests: 651 web unit tests and production build pass. The connection Storybook suite exercises copied prompts, personal creation, ownership, mobile/desktop layouts and errors with synthetic fixtures. Liven independently qualifies one-consent setup with the official MCP SDK, browser and real PostgREST. No real persona has been changed for testing.

Brad explicitly authorised and completed production activation on 12 November: the expired Liven confidential credential was replaced with a new 90-day secret (expires 10 February 2027), its old test-account restriction was removed, and Vercel production configuration was updated. Heard runtime `ce8b3eb` is deployed as `dpl_7Xuc8w6u25TNPdd63gykTLhaPA4p` (READY), verified at `heardme.app`. Liven runtime `d5d76db` is deployed as Railway `1ff9627c-92e7-4b16-86b1-5f76301fcafa` (SUCCESS). The complete one-consent SDK/browser synthetic suite passes against production HTTPS. User consent, target ownership and revocation checks remain enforced.

Two existing Next build blockers were corrected: the setup route now takes a required Request and read-link rate-limit constants live outside the route module. Existing tab-count tests were updated to the current six-tab interface.


## Connection feedback follow-up

Connection and automatic profile application now use a profile-shaped skeleton with a polite accessible loading status. The connected row includes the existing Liven brand mark and keeps Manage keyboard-accessible. Failed managed-profile availability checks show a retry instead of silently removing the connection area. The profile identity no longer remounts when its private profile room first appears.

Validation: 651 unit tests; production webpack build; Storybook build; 22 focused browser checks including connected status after reload, retry, mobile/desktop skeletons and one stable identity while details arrive. The transient production duplicate could not be independently reproduced; the browser regression confirms a single retained identity through the room transition. Physical-device testing remains outstanding. No credentials, grants or real profiles are changed by this UI follow-up.

Runtime `a0d62ad` deployed to Vercel `dpl_Eja5yuviiRzaDdmaesyZ9CRjjxBR` (READY). Mobile dark-mode inspection additionally verified the decoded logo and keyboard access to Manage.
