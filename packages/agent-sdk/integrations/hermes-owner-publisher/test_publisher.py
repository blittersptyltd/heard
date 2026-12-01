import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock
from PIL import Image

spec = importlib.util.spec_from_file_location(
    "owner_publisher", Path(__file__).with_name("__init__.py")
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class OwnerApproval(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name)
        data = home / "plugin-data/heard-owner-publisher"
        data.mkdir(parents=True)
        storage = home / "social"
        storage.mkdir()
        self.image = home / "photo.png"
        Image.new("RGB", (5, 5)).save(self.image)
        binding = home / "pair.json"
        actor = "@summer:test"
        binding.write_text(
            json.dumps(
                dict(
                    home=str(home),
                    storage=str(home),
                    profile="summer",
                    owner="@brad:test",
                    socialUserId=actor,
                )
            )
        )
        (home / "hermes-control.json").write_text(
            json.dumps(
                dict(sessionId="owner-bot", profile="summer", ownerUserId="@brad:test")
            )
        )
        (data / "config.json").write_text(
            json.dumps(
                dict(
                    connection=str(binding),
                    actor=actor,
                    storage=str(storage),
                    photoRoots=[str(home)],
                    appUrl="https://example.test",
                )
            )
        )
        self.pub = module.Publisher(home)
        self.draft = self.pub.stage(
            "owner-bot", self.image, "Golden hour", "everyone", "Swimwear", True
        )
        self.send = AsyncMock(return_value={"eventId": "$once"})
        self.pub.call = self.send

    def command(self, session, message, **extra):
        return self.pub.command(session_id=session, user_message=message, **extra)

    def test_preview_and_social_have_no_write(self):
        for session, message, extra in [
            ("other", self.draft["approval"], {}),
            ("owner-bot", "Someone said: " + self.draft["approval"], {}),
            ("owner-bot", self.draft["approval"], {"parent_session_id": "other"}),
            ("owner-bot", "Preview Heard " + self.draft["draft"], {}),
        ]:
            self.command(session, message, **extra)
        self.send.assert_not_awaited()
        with self.assertRaises(ValueError):
            self.pub.stage("other", self.image, "", "everyone", "", True)

    def test_private_user_approves_exact_bytes_once(self):
        async def check(name, args):
            assert name == "post_to_profile" and args["audience"] == "everyone"
            assert (
                args["contentWarning"] == "Swimwear"
                and args["sensitive"]
                and args["text"] == "Golden hour"
            )
            assert (
                Path(args["images"][0]["path"]).read_bytes() == self.image.read_bytes()
            )
            return {"eventId": "$once"}

        self.send.side_effect = check
        result = self.command("owner-bot", self.draft["approval"])
        self.assertIn("post=%24once", result["context"])
        self.command("owner-bot", self.draft["approval"])
        self.send.assert_awaited_once()

    def test_changed_photo_is_refused(self):
        Path(self.draft["photo"]).write_bytes(b"changed")
        self.assertIn(
            "changed", self.command("owner-bot", self.draft["approval"])["context"]
        )
        self.send.assert_not_awaited()

    def test_uncertain_delivery_held_and_reconciled(self):
        self.send.side_effect = RuntimeError("timed out")
        self.command("owner-bot", self.draft["approval"])
        self.command("owner-bot", self.draft["approval"])
        action = self.send.await_args.args[1]["actionId"]
        (self.pub.storage / "post-log.jsonl").write_text(
            json.dumps(
                dict(
                    access="publisher",
                    actionId=action,
                    outcome="posted",
                    eventId="$found",
                )
            )
        )
        self.assertIn(
            "post=%24found",
            self.command("owner-bot", self.draft["approval"])["context"],
        )
        self.send.assert_awaited_once()

    def test_refused_policy_can_be_retried_by_owner(self):
        self.send.return_value = {"policyRefusal": "Daily cap reached"}
        self.assertIn(
            "Daily cap", self.command("owner-bot", self.draft["approval"])["context"]
        )
        self.assertEqual(
            self.pub.preview("owner-bot", self.draft["draft"])["state"], "draft"
        )


if __name__ == "__main__":
    unittest.main()
