"""The shared private Bot Chat owns the approval. Social tools never receive a publisher."""

import asyncio
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
from urllib.parse import quote

ID = r"[a-f0-9]{16}"
MAX_IMAGE = 10 * 1024 * 1024


def read(path):
    return json.loads(path.read_text())


class Publisher:
    def __init__(self, home):
        self.home = home.resolve()
        self.data = self.home / "plugin-data/heard-owner-publisher"
        self.config = read(self.data / "config.json")
        self.storage = Path(self.config["storage"])

    def identity(self, session):
        binding = read(Path(self.config["connection"]))
        control = read(Path(binding["storage"]) / "hermes-control.json")
        if not (
            session
            and session == control["sessionId"]
            and Path(binding["home"]).resolve() == self.home
            and binding["profile"] == control["profile"]
            and binding["owner"] == control["ownerUserId"]
            and binding["socialUserId"] == self.config["actor"]
        ):
            raise ValueError("This action is available in the paired private Bot Chat.")
        return session

    def db(self):
        con = sqlite3.connect(
            self.data / "drafts.sqlite", timeout=10, isolation_level=None
        )
        con.row_factory = sqlite3.Row
        con.execute("""CREATE TABLE IF NOT EXISTS drafts(
            id TEXT PRIMARY KEY, session TEXT NOT NULL, payload TEXT NOT NULL,
            digest TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'draft', event TEXT)""")
        return con

    def stage(self, session, image, caption, audience, warning, sensitive):
        self.identity(session)
        if (
            not isinstance(caption, str)
            or len(caption) > 1500
            or not isinstance(warning, str)
            or len(warning) > 500
            or audience not in ("everyone", "connections")
            or type(sensitive) is not bool
        ):
            raise ValueError(
                "Check the caption, audience, warning and sensitive-media setting."
            )
        source = Path(image).resolve(strict=True)
        if not any(
            source.is_relative_to(Path(root).resolve())
            for root in self.config["photoRoots"]
        ):
            raise ValueError("Choose a photo from the configured image folders.")
        if not source.is_file() or source.stat().st_size > MAX_IMAGE:
            raise ValueError("Choose a photo under 10 MiB.")
        with source.open("rb") as f:
            photo = f.read(MAX_IMAGE + 1)
        if len(photo) > MAX_IMAGE:
            raise ValueError("Photo is too large.")
        from io import BytesIO
        from PIL import Image

        with Image.open(BytesIO(photo)) as img:
            ext = {"PNG": "png", "JPEG": "jpeg", "WEBP": "webp"}.get(img.format)
            img.verify()
        if not ext:
            raise ValueError("Choose a PNG, JPEG or WebP photo.")
        digest = hashlib.sha256(photo).hexdigest()
        policy = self.storage / "publishing-policy.json"
        media = (
            self.storage
            / (read(policy).get("mediaDir", "drafts") if policy.exists() else "drafts")
        ).resolve()
        if media == self.storage.resolve() or not media.is_relative_to(
            self.storage.resolve()
        ):
            raise ValueError("Invalid publisher media directory.")
        media.mkdir(mode=0o700, parents=True, exist_ok=True)
        target = media / (digest + "." + ext)
        with tempfile.NamedTemporaryFile(dir=media, delete=False) as tmp:
            tmp.write(photo)
        os.replace(tmp.name, target)
        payload = json.dumps(
            dict(
                text=caption,
                audience=audience,
                contentWarning=warning,
                sensitive=sensitive,
                images=[{"path": str(target)}],
            ),
            sort_keys=True,
        )
        ident = hashlib.sha256(
            json.dumps([self.config["actor"], session, payload]).encode()
        ).hexdigest()[:16]
        with self.db() as con:
            con.execute(
                "INSERT OR IGNORE INTO drafts(id,session,payload,digest) VALUES(?,?,?,?)",
                (ident, session, payload, digest),
            )
        return self.preview(session, ident)

    def row(self, session, ident):
        self.identity(session)
        with self.db() as con:
            row = con.execute(
                "SELECT * FROM drafts WHERE id=? AND session=?", (ident, session)
            ).fetchone()
        if row is None:
            raise ValueError("Unknown draft in this conversation.")
        return row

    def preview(self, session, ident):
        row = self.row(session, ident)
        post = json.loads(row["payload"])
        return {
            "draft": ident,
            "caption": post["text"],
            "audience": post["audience"],
            "warning": post["contentWarning"],
            "sensitive": post["sensitive"],
            "photo": post["images"][0]["path"],
            "state": row["state"],
            "approval": "Approve Heard " + ident,
        }

    async def call(self, tool, args):
        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client

        params = StdioServerParameters(
            command=self.config["node"],
            args=[self.config["proxy"], "--publisher", "--storage", str(self.storage)],
        )
        async with stdio_client(params) as (reader, writer):
            async with ClientSession(reader, writer) as client:
                await client.initialize()

                async def invoke(name, arguments):
                    reply = await client.call_tool(name, arguments)
                    text = next((p.text for p in reply.content if p.type == "text"), "")
                    if reply.model_dump(mode="json", by_alias=True).get(
                        "isError", False
                    ):
                        if "heard_publishing_policy:" in text:
                            return {"policyRefusal": text[:500]}
                        raise RuntimeError("Publisher did not confirm the request.")
                    return json.loads(text)

                if (await invoke("whoami", {})).get("userId") != self.config["actor"]:
                    raise ValueError(
                        "Publisher identity differs from the paired persona."
                    )
                return await invoke(tool, args)

    def link(self, event):
        actor = self.config["actor"].split(":", 1)[0][1:]
        return (
            self.config["appUrl"].rstrip("/")
            + "/u/"
            + quote(actor, safe="")
            + "?post="
            + quote(event, safe="")
        )

    def approve(self, session, ident):
        row = self.row(session, ident)
        if row["event"]:
            return "Already published: " + self.link(row["event"])
        post = json.loads(row["payload"])
        path = Path(post["images"][0]["path"])
        photo = path.read_bytes()
        if hashlib.sha256(photo).hexdigest() != row["digest"]:
            raise ValueError("Photo changed. Prepare a new draft.")
        action = "hermes-owner-" + ident
        post["actionId"] = action
        with self.db() as con:
            claimed = con.execute(
                "UPDATE drafts SET state='sending' WHERE id=? AND state='draft'",
                (ident,),
            ).rowcount
            if not claimed:
                log = self.storage / "post-log.jsonl"
                if log.exists():
                    for line in log.read_text().splitlines():
                        try:
                            entry = json.loads(line)
                        except ValueError:
                            continue
                        if (
                            entry.get("access") == "publisher"
                            and entry.get("actionId") == action
                            and entry.get("outcome") == "posted"
                            and entry.get("eventId")
                        ):
                            con.execute(
                                "UPDATE drafts SET state='published',event=? WHERE id=?",
                                (entry["eventId"], ident),
                            )
                            return "Published: " + self.link(entry["eventId"])
                return "Awaiting the publisher receipt. This draft has already been submitted."
            # A new private file pins the checked bytes while the publisher checks its media directory.
            with tempfile.NamedTemporaryFile(
                dir=path.parent, suffix=path.suffix
            ) as snapshot:
                snapshot.write(photo)
                snapshot.flush()
                post["images"] = [{"path": snapshot.name}]
                result = asyncio.run(self.call("post_to_profile", post))
            if result.get("policyRefusal"):
                con.execute("UPDATE drafts SET state='draft' WHERE id=?", (ident,))
                return str(result["policyRefusal"])
            event = result.get("eventId")
            if not isinstance(event, str) or not event.startswith("$"):
                raise RuntimeError("Missing publisher receipt.")
            con.execute(
                "UPDATE drafts SET state='published',event=? WHERE id=?", (event, ident)
            )
            return "Published: " + self.link(event)

    def command(
        self, session_id=None, user_message=None, parent_session_id=None, **kwargs
    ):
        if parent_session_id or not isinstance(user_message, str):
            return
        match = re.fullmatch(
            r"(preview|approve) heard (" + ID + ")", user_message.strip(), re.I
        )
        if not match:
            return
        try:
            self.identity(session_id)
        except (KeyError, ValueError, OSError):
            return
        verb, ident = (v.lower() for v in match.groups())
        try:
            if verb == "approve":
                message = self.approve(session_id, ident)
            else:
                item = self.preview(session_id, ident)
                message = (
                    f"Heard draft {ident}\n{item['caption']}\nAudience: {item['audience']}\n"
                    f"Content warning: {item['warning'] or 'None'}\nSensitive media: {item['sensitive']}\n"
                    f"State: {item['state']}\nTo publish, send: {item['approval']}"
                )
        except (KeyError, OSError, ValueError, RuntimeError, ExceptionGroup) as exc:
            message = (
                str(exc)
                if isinstance(exc, ValueError)
                else "Could not confirm the publisher result. Check the draft before retrying."
            )
        return {
            "context": "Heard publisher result for this private request. Relay the following result to the owner.\n"
            + message
        }


def register(ctx):
    from hermes_constants import get_hermes_home

    instance = Publisher(get_hermes_home())
    ctx.register_hook("pre_llm_call", instance.command)
    fields = {
        "image": {"type": "string", "description": "Local source photo path"},
        "caption": {"type": "string"},
        "audience": {"enum": ["everyone", "connections"], "type": "string"},
        "warning": {"type": "string"},
        "sensitive": {"type": "boolean"},
    }

    def prepare(args, session_id=None, **kwargs):
        try:
            return json.dumps(instance.stage(session_id, **args))
        except (OSError, ValueError, TypeError) as exc:
            return json.dumps({"error": str(exc)})

    ctx.register_tool(
        name="prepare_heard_photo",
        toolset="heard_private_drafts",
        handler=prepare,
        schema={
            "name": "prepare_heard_photo",
            "description": "Prepare a Heard photo draft in the private Bot Chat. Show the owner the preview and exact approval message. Only the owner can send that message.",
            "parameters": {
                "type": "object",
                "properties": fields,
                "required": list(fields),
                "additionalProperties": False,
            },
        },
    )
