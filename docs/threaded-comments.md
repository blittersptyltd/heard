# Threaded comments

## Reading and replying

A direct comment starts a branch. Reply places a response under the selected comment. Siblings appear oldest first. The Replying to label identifies the target before submission. Cancelling the target keeps the draft. Screen readers announce the parent. The same label becomes visible once the indentation stops increasing.

| Reference | Decision for Heard |
| --- | --- |
| [Atlassian Comment](https://atlassian.design/components/comment) | Keep the author, content and actions together in the existing comment row. Use a thin line for nested responses. |
| [GitLab comments and threads](https://docs.gitlab.com/user/discussions/) | Let readers reply in context and hide a whole branch with a count. Keep other branches and drafts intact. |
| [W3C disclosure pattern](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/) | Use a native button with an expanded state. Enter and Space toggle descendants. Hidden controls leave the tab order. |
| [WCAG reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) | Size the indent to the discussion column. At 320 CSS pixels, four steps of 14 pixels leave room to read and tap. Columns from 480 pixels wide use 22 pixels per step. |

The Reddit mobile reference places the byline above the text, with minimal chrome and vertical guides. Heard uses this layout with reactions and Reply below the text. Tapping text leaves the thread open. A dedicated reply count and chevron toggle each branch in place, and reopening a parent preserves the reader’s choices further down. These choices address individual reports of [unintentional collapse](https://www.reddit.com/r/ideasfortheadmins/comments/19e3qz4/) and [losing context in deep discussions](https://www.reddit.com/r/bugs/comments/vbytfh/).

The four-step cap is a visual choice. The data keeps the immediate parent at every depth. Missing parents leave a readable comment. Duplicate IDs, cycles and long chains are handled iteratively.

## Storage and access

- Matrix uses the original post as the thread root and the immediate comment as the reply target. Legacy fallback links stay at the top level. Text and photo replies inherit the existing room and Community checks. Direct replies use the Comments push preference.
- ActivityPub uses the canonical parent URI in [inReplyTo](https://www.w3.org/TR/activitystreams-vocabulary/#dfn-inreplyto). Keep the root separately for visibility, counts and routing. Confirm the parent before writing. The post author retains the existing permission to answer incoming Fediverse comments publicly on a Heard post.
- On imported posts, [Mastodon context](https://docs.joinmastodon.org/methods/statuses/#context) supplies instance-local identifiers. Resolve these to canonical URIs. Heard echoes can connect descendants but only Heard supplies their local content. Replies missing from public context, hidden by permissions or beyond the retrieval limits may be absent. Never infer a parent from timing alone.

## Verification and rollout

Use the core comments, groups and push tests against an isolated Matrix server. Run web tests and both threaded-comments and federated-discussion Playwright specs against Storybook. Check 320, 390, 820, 1180 and 1440 CSS pixels, keyboard disclosure, draft preservation and zoom.

For federation, start a public thread on each side with test accounts. Alternate replies across servers three times per root. Compare each saved parent URI with the preceding object. Check Mastodon's stored parent and the returned context, including the replies below Heard echoes. Repeat with a hidden root and confirm no new public entry appears.

Apply [the migration](operations/20270102040500_threaded_comments.sql) before enabling the updated web server and workers. Use [the SQL checks](operations/threaded_comments_test.sql) on a disposable database. This web release uses a compatibility module with the 0.1.29 core. The local Mastodon 4.5.0 test exchanged activity payloads directly. A live signed HTTP exchange still needs a test deployment and designated test accounts.
