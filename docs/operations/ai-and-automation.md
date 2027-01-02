# AI and automation in Heard

Open **Server administration → AI and automation** as the primary owner. The same form serves every installation. A saved policy takes precedence over the initial values.

| Control | heardme.app | blitters.heardme.app |
| --- | --- | --- |
| Generated text and media | Label | Block known generated work |
| Built-in AI | Available by choice | Off |
| Automation | Approved services only | Off and paused |
| Author declaration | Optional | Required |
| Missing origin on incoming posts | Show immediately | Show immediately |

Before the first save, the app uses `NEXT_PUBLIC_SERVER_NAME`. The Blitters hostname selects the stricter preset. Other hostnames start with the primary preset. The approved list starts empty. Only add verified service IDs. A service must still meet the author's access rules. A scheduled weather alert can meet a no-generated-work policy.

## Choosing who can automate posts

**Approved services only** checks each service against the saved list. Enter a Heard service ID such as `@weather:example.org` on each line. A Fediverse handle such as `@weather@example.org` is not a local service ID.

**Allow all automation** lets services with posting access publish, reply and schedule posts without individual approval. The previous approval list remains available when switching back. This option leaves service suspensions, AI rules, declarations and account permissions in force. It does not change which incoming Fediverse posts appear.

## Pausing services

Turning automation off prevents new automated sends and blocks pending automated delivery at the next policy check. It keeps the approval list and does not erase earlier posts. Switching to either enabled mode leaves the pause in place until the owner selects the restart checkbox and saves. Check the service list and any external scheduler backlogs before restarting. Heard cannot cancel a request already delivered or control the process running on another machine.

## Disclosures and review

Incoming posts without a disclosure appear immediately without an origin badge. They remain unclassified. Account badges describe the author separately. A post report or account label request opens a review.

The composer asks about generated text and individual attachments. On the API, `disclosure.aiMedia` uses zero-based indices in image then video order. The editor and the moderator form show numbers starting at one. `disclosure.declared` records the author's declaration. A Heard assistant acting for a person receives a publication label even if the assistant's name is hidden.

A label describes a known origin. Missing labels prove nothing about authorship. Pasted content, unsupported clients and encrypted messages can lack evidence. Heard doesn't use writing style, detector scores, app names or assistive technology as evidence. The gateway only checks visible metadata and service identity. It cannot inspect encrypted contents.

For a Heard or Fediverse account, choose **Label account…** in the post menu or on the profile. Selecting **Automated** or **AI** and saving sends a request to this server’s moderation queue and sets your personal label. A report alert appears in the admin workspace. Moderators see your identity and any note. Repeating the same request while it is open creates no extra alert. Previous personal labels stay private until you choose **Request review**. **Report an incorrect label** requests review without changing your personal filter.

In **Moderation**, check the account and direct evidence. Explain your decision. You can keep, apply, replace or remove the server label. A server label applies to existing and future posts until changed on that installation. It takes precedence over the personal badge. **Human** hides posts and reposts from labelled accounts even when the service has permission to publish. Clearing a personal or server label leaves other labels intact. No account request changes publishing permissions, federation or visibility for other readers.

Use **Block account…** for Heard accounts and **Message** for eligible Heard connections. For Fediverse accounts, **Block from my feeds…** hides posts and reposts in your feeds. Undo this in **Connections → Blocked from my feeds**. This does not prevent contact on the other server.

Use **Report post… → Undisclosed AI or automation** or **Incorrect AI or automation label** to flag a specific post. In **Moderation**, check the author, source and evidence. Reports leave the post visible. A decision can add a label, restrict the post or suspend the service. Adding a generated-work label on a server that blocks that work also hides it. Explain the decision without revealing the reporter. Local authors and owners of registered active services can appeal in **Settings → Moderation decisions and appeals**. Reversing a post restriction and lifting a service suspension are separate decisions. This flow provides no cross-server appeal inbox.

## Release and verification

On each installation, apply `docs/operations/20270103000000_ai_automation.sql` if missing, followed by `docs/operations/20270104000000_account_labels.sql` before updating the web app. The latter uses the existing report notification trigger. Build the core package before web and SDK builds. Deploy the corresponding auth gateway with the web app's gateway key and Heard auth URL. Update SDK clients so the tools can pass declarations. Check these dependencies separately from a web-only update.

In Storybook open **Server administration → AI and automation → Comparison**. The preview contains a fictional approved weather service and simulated reports. None of its buttons send content to a server.

For the API and database test, run `bash docs/operations/test-automation.sh` from the checkout with Docker, pnpm and a built core package. The script creates a disposable PostgreSQL instance, applies both migrations and runs PostgREST on loopback. It uses fixture identities. It checks personal requests, duplicate handling, alerts, server labels and corrections for local and Fediverse actors. It checks the feed and the moderator queue before and after a report, then exercises restriction, suspension, appeal and restart. It removes its containers and network on exit.
