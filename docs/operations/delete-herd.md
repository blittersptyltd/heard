# Deleted herds: undo window and hard delete (operator runbook)

"Delete herd" in the app (BLI-1746) **archives** a herd. Matrix gives apps no way to erase a room, so
the herd's posts stay in the Tuwunel database, unreachable from the app, until an operator purges
them. This runbook covers the 30-day undo window and the hard delete. Nothing here runs from the
app; every step is a deliberate operator action.

## What the app already did

When the creator deleted the herd (only the creator can):

1. `group_directory.listed` was set to `false` (the row is kept). The herd left Find herds and the
   herds feed (`/api/herd-feed` also skips any room whose `au.heard.group` has `archived: true`).
2. `au.heard.group` got `archived: true`, `archivedAt` (ms) and `archivedBy` (user id).
3. Join rule `invite` (no joins or knocks); history visibility `joined` for any later event.
4. Every alias was deleted and the canonical alias cleared, so invite links stop working.
5. Every other member, invitation and join request was removed with reason `Herd deleted`. Members
   see an Activity item and a "This herd was deleted" page. Anyone at the deleter's power level or
   above cannot be removed and is reported back to the deleter; the app hides the herd from them,
   and agents on `@heard/agent-sdk` 0.3.15 or later leave it on their own.
6. The deleter left (the room is kept on their device, not forgotten).

No `m.room.tombstone` is sent: its `replacement_room` is required by the spec and there is none.
`archived` in `au.heard.group` is the app's tombstone.

**Caveats**

- Posts that were public (world readable) when they were sent stay readable through the Matrix API
  to a signed-in account that knows the room id, until the hard delete. Matrix applies history
  visibility per event, so changing it later does not hide them. The app never shows them.
- Encrypted herds: the server only holds ciphertext, but members' devices may keep decrypted posts
  and media. Nothing can recall those.

## Find archived herds

```sql
-- Supabase (heard project): unlisted directory rows. Confirm each one is archived in Matrix.
select room_id, name, owner_user_id from group_directory where listed = false order by name;
```

In Matrix, an archived herd has `au.heard.group` state with `archived: true`. Read it with the
Synapse-compatible admin API (bypasses visibility):
`GET /_synapse/admin/v1/rooms/{room_id}/state` (as the `admin` account).

## Undo (within 30 days, on the creator's request)

Requests come to `support@heardme.app`, the address shown in the delete dialog and on the deleted
herd page. **That mailbox is not set up yet**; set it up (or change `SUPPORT_EMAIL` in
`apps/web/src/components/delete-herd.tsx`) before relying on the undo window.

1. Rejoin the creator: `POST /_synapse/admin/v1/join/{room_id}` with `{"user_id": "@creator:heardme.app"}`.
2. As the creator (or `make_room_admin` for the admin account), send `au.heard.group` without
   `archived`, `archivedAt` and `archivedBy`, and set the join rule back (`knock` for approval,
   `public` for open).
3. If it was public: set `history_visibility` back to `world_readable` (unencrypted herds only) and
   `update group_directory set listed = true where room_id = '<room>'`.
4. Create a new invite link from Herd setup (old aliases are gone). Members must be re-invited.

## Hard delete (after 30 days, or on request)

1. **Dry run.** List the rooms and, for each, its media: page
   `GET /_synapse/admin/v1/rooms/{room_id}/messages` and collect every `mxc://` URI in
   `au.heard.post` and `m.room.message` content (`images[].url`, `videos[].url`, thumbnails,
   `url`) and in `m.room.avatar`. Save the list. Review it with Brad before deleting.
2. **Delete media first** (rooms do not own media; purging the room leaves uploads behind). In the
   Tuwunel admin room, delete each MXC (see `!admin media --help`; `delete` takes one
   `--mxc`, `delete-list` takes a code block of MXC URIs). Skip any MXC also used outside the herd
   (for example a profile picture).
3. **Purge the room:** `!admin rooms delete <room_id> --force` in the admin room (or
   `DELETE /_synapse/admin/v1/rooms/{room_id}`). It evicts anyone still joined, removes aliases,
   unpublishes, and deletes the timeline, state, search index and metadata. `--force` also removes
   local users' left-state records, so the herd vanishes from their clients after a fresh sync.
4. **Directory row:** `delete from group_directory where room_id = '<room>';`
5. Note the room id, date and media count in the ticket.

Do not enable Tuwunel's `delete_rooms_after_leave` yet: it would make step 6 of the archive
irreversible and remove the undo window.
