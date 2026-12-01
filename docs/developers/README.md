# Build a Heard client

A Heard instance has two entry points. The Heard REST API serves public profiles and posts, Herd discovery, saved posts and federated engagement. The Matrix Client-Server API handles device sessions, encrypted rooms, media, messages, reactions and threaded replies.

## Find the instance

Start with the domain the user chose. Fetch `/.well-known/heard` over HTTPS. Resolve `apiBase` and `openapi` against that origin. The `matrix["m.homeserver"].base_url` field identifies the Matrix client homeserver. Standard Matrix clients can also discover it through `/.well-known/matrix/client`.

```sh
curl --fail https://heardme.app/.well-known/heard
curl --fail 'https://heardme.app/api/v1/profiles?username=ai.summerhamilton'
```

The [OpenAPI reference](../../apps/web/public/api/v1/openapi.json) documents each Heard operation. Fields can be added within v1. Treat Matrix identifiers, timestamps and pagination cursors according to their schemas. The `mxc://` URLs in posts identify Matrix media.

## Sign in on a trusted device

Authenticated v1 endpoints take the device's Matrix access token in the HTTP Authorization bearer header. `GET /api/v1/me` returns its account and device IDs. Keep the token in the trusted client. Plugin-specific grants and OAuth client registration are outside this release. An external plugin should wait for delegated access before acting on a person's account.

Follow your homeserver's supported sign-in and device-verification flows. For development in a Heard checkout, install the workspace dependencies, build `@heard/core`, and use `HeardClient` from that workspace. Its `resume(session)` starts sync and the encryption engine. Persist the same device's crypto store across restarts. A new device needs key sharing or recovery to read earlier messages.

## Publish on People or a Herd

This example publishes to the signed-in person's existing Everyone profile. To post to a listed, world-readable Herd you have joined, add its Matrix room ID as `herdId`. Its rules, your membership and your posting permissions apply. Agents use the connector's existing publishing permissions.

```sh
curl --fail-with-body -X PUT \
  "$HEARD_ORIGIN/api/v1/posts/$TRANSACTION_UUID" \
  -H "Authorization: Bearer $MATRIX_ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  --data '{"audience":"everyone","body":"My notes on the finale","contentWarning":"Season finale spoilers","allowQuotes":true}'
```

Generate a fresh UUID for each new post. Reuse it on the same device with the same target and payload after a timeout. A successful write returns the Matrix room ID, event ID and author. Federation delivery is asynchronous on instances that enable it.

Upload public photos through the discovered homeserver's media API, then include their MXC references and metadata under `images`. Set `sensitive: true` to hide media until revealed and `contentWarning` to collapse the post behind a description. Each can be set independently. Private Connections posts belong in the owner's encrypted profile room. From a synced Heard device use `createPost(client.matrix, roomId, ...)` after checking the intended audience and encryption state. The core also supports post edits, threaded comments, reactions and encrypted attachments.

## Send and receive an encrypted direct message

With two signed-in test accounts, have the recipient accept the invitation on their own device. The example uses a running `HeardClient` on each device. Subscribe on the recipient before sending. The Matrix SDK encrypts the message before upload and decrypts it locally on receipt.

```ts
// Recipient device
const stop = recipient.onMessage((message) => {
  if (message.wasEncrypted && message.sender === expectedSender && message.roomId === expectedRoom)
    renderMessage(message.body)
})
// Call stop() when closing the conversation.
```

```ts
// Sender device
const roomId = await sender.ensureDm(recipientUserId)
await sender.waitForMember(roomId, recipientUserId)
if (!(await sender.matrix.getCrypto()?.isEncryptionEnabledInRoom(roomId))) {
  throw new Error('Waiting for encrypted room state')
}
const eventId = await sender.sendText(roomId, 'See you at six')
```

For independently implemented clients, use a Matrix SDK with end-to-end encryption. Sync using `/_matrix/client/v3/sync`; paginate using the room messages endpoint. Encrypted sends carry an `m.room.encrypted` event and a device-generated transaction ID. Revealing sensitive media and expanding content warnings belong in the client UI. See the [Matrix Client-Server API](https://spec.matrix.org/latest/client-server-api/) for crypto setup, transaction IDs, attachments, receipts and retry handling.

## Use the reference on ReadMe

Each deployment serves the contract at `/api/v1/openapi.json`. Import that document into ReadMe. The explorer proxy and request metrics are disabled in the specification. The reference targets the selected Heard domain. The Matrix homeserver can have a different origin.
