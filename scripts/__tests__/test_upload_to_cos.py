import importlib.util
import io
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from qcloud_cos import CosS3Client

script = Path(__file__).parents[1] / "upload-to-cos.py"
spec = importlib.util.spec_from_file_location("upload_to_cos", script)
assert spec is not None and spec.loader is not None
uploader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(uploader)


class UploadToCosTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {
            "COS_SECRET_ID": "test-id",
            "COS_SECRET_KEY": "test-secret",
            "COS_REGION": "ap-johorbahru",
            "COS_BUCKET": "test-1234567890",
        }, clear=True))
        self.enterContext(patch.object(sys, "argv", [str(script), str(self.root), "v1.2.3"]))
        self.output = self.enterContext(redirect_stdout(io.StringIO()))
        self.enterContext(redirect_stderr(self.output))
        self.enterContext(patch("requests.Session.send", side_effect=AssertionError("Unexpected network request")))

    def test_mirrors_installers_and_signatures_only(self):
        files = [
            "alwith-u_1.2.3_macos_aarch64.dmg", "alwith-u_1.2.3_macos_aarch64.app.tar.gz",
            "alwith-u_1.2.3_macos_aarch64.app.tar.gz.sig", "alwith-u_1.2.3_windows_x64.msi",
            "alwith-u_1.2.3_windows_x64-setup.exe", "alwith-u_1.2.3_windows_x64-setup.exe.sig",
        ]
        for name in files + ["latest.json", "notes.txt"]:
            (self.root / name).write_bytes(b"fixture")
        with patch.object(CosS3Client, "put_object") as put:
            self.assertEqual(uploader.main(), 0)
            self.assertEqual([c.kwargs["Key"] for c in put.call_args_list],
                             ["alwith-u/release/v1.2.3/" + name for name in sorted(files)])
            for call in put.call_args_list:
                self.assertEqual(call.kwargs["Bucket"], "test-1234567890")
                self.assertTrue(call.kwargs["EnableMD5"])

    def test_large_installer_uses_multipart_upload(self):
        with (self.root / "alwith-u_1.2.3_macos_aarch64.dmg").open("wb") as file:
            file.truncate(16 * 1024 * 1024 + 4096)
        with (
            patch.object(CosS3Client, "list_multipart_uploads", return_value={}),
            patch.object(CosS3Client, "create_multipart_upload", return_value={"UploadId": "test"}),
            patch.object(CosS3Client, "upload_part", return_value={"ETag": "test"}) as part,
            patch.object(CosS3Client, "complete_multipart_upload") as complete,
        ):
            self.assertEqual(uploader.main(), 0)
            self.assertEqual(part.call_count, 3)
            complete.assert_called_once()

    def test_validates_every_asset_before_upload(self):
        (self.root / "alwith-u_1.2.3_windows_x64.msi").write_bytes(b"fixture")
        with patch.object(CosS3Client, "upload_file") as upload:
            for name, data in [("alwith-u_2.0.0_b.dmg", b"fixture"), ("alwith-u_1.2.3_z.exe", b"")]:
                file = self.root / name
                file.write_bytes(data)
                self.assertEqual(uploader.main(), 1)
                file.unlink()
            sys.argv[2] = "v1.2.3/../other"
            self.assertEqual(uploader.main(), 1)
            upload.assert_not_called()

    def test_missing_configuration_and_sdk_failures_stop_release_without_leaking_secrets(self):
        (self.root / "alwith-u_1.2.3_windows_x64.msi").write_bytes(b"fixture")
        with patch.object(CosS3Client, "upload_file", side_effect=RuntimeError("test-secret")) as upload:
            with patch.dict(os.environ, {"COS_SECRET_KEY": ""}):
                self.assertEqual(uploader.main(), 1)
                upload.assert_not_called()
            self.assertEqual(uploader.main(), 1)
            upload.assert_called_once()
            self.assertNotIn("test-secret", self.output.getvalue())
