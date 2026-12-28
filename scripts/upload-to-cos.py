"""Mirror tagged GitHub release binaries to COS; leave updater metadata unchanged."""

import logging
import os
import re
import sys
from collections.abc import Callable
from pathlib import Path


def mirror_release(directory: Path, tag: str, upload: Callable[[Path, str], None]) -> int:
    number = r"(?:0|[1-9][0-9]*)"
    identifier = rf"(?:{number}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)"
    if not re.fullmatch(rf"v{number}\.{number}\.{number}(?:-{identifier}(?:\.{identifier})*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?", tag):
        raise ValueError("Expected a v<semver> release tag")
    files = sorted(
        file for file in directory.iterdir()
        if file.is_file() and not file.is_symlink()
        and re.search(r"\.(dmg|exe|msi|app\.tar\.gz)(\.sig)?$", file.name)
    )
    if not files:
        raise ValueError("No release assets found to mirror")
    # Validate the whole set before the first write to COS.
    for file in files:
        if not file.name.startswith(f"alwith-u_{tag[1:]}_"):
            raise ValueError(f"Asset version does not match {tag}: {file.name}")
        if file.stat().st_size == 0:
            raise ValueError(f"Release asset is empty: {file.name}")
    for file in files:
        upload(file, f"alwith-u/release/{tag}/{file.name}")
    return len(files)


def main() -> int:
    if len(sys.argv) != 3:
        print("Usage: python scripts/upload-to-cos.py <directory> <tag>", file=sys.stderr)
        return 1
    required = ("COS_SECRET_ID", "COS_SECRET_KEY", "COS_REGION", "COS_BUCKET")
    missing = [name for name in required if not os.environ.get(name, "").strip()]
    if missing:
        print(f"ERROR: Missing required variables: {', '.join(missing)}", file=sys.stderr)
        return 1

    try:
        from qcloud_cos import CosConfig, CosS3Client
        from qcloud_cos.cos_exception import CosServiceError

        # SDK retries can log signed requests. Report only safe service diagnostics.
        logging.getLogger("qcloud_cos").addHandler(logging.NullHandler())
        logging.getLogger("qcloud_cos").propagate = False
        config = CosConfig(
            Region=os.environ["COS_REGION"],
            SecretId=os.environ["COS_SECRET_ID"],
            SecretKey=os.environ["COS_SECRET_KEY"],
            Scheme="https",
            Timeout=180,
        )
        client = CosS3Client(config)
        bucket = os.environ["COS_BUCKET"]
    except Exception as error:
        print(f"ERROR: COS initialization failed ({type(error).__name__})", file=sys.stderr)
        return 1

    def upload(file: Path, key: str) -> None:
        try:
            client.upload_file(
                Bucket=bucket, Key=key, LocalFilePath=str(file), PartSize=8, EnableMD5=True
            )
        except CosServiceError as error:
            raise RuntimeError(
                f"COS upload failed: {key} (HTTP {error.get_status_code()}, "
                f"{error.get_error_code()}, request_id={error.get_request_id()})"
            ) from None
        except Exception as error:
            raise RuntimeError(f"COS upload failed: {key} ({type(error).__name__})") from None
        print(f"Uploaded: cos://{bucket}/{key}")

    try:
        count = mirror_release(Path(sys.argv[1]).resolve(), sys.argv[2], upload)
    except (ValueError, OSError, RuntimeError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1
    print(f"Mirrored {count} release assets to COS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
